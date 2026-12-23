#!/usr/bin/env python3
"""Turn Claude Code cloud-session events (as returned by the list_events tool) into
`{date}-claude-cloud-{export time}.md` files in the same layout the local extractor writes.

Input: files or folders of files, each either a raw list_events result ({"ccr": {"data": [...]}}), a bare
JSON list of events, or JSONL (one event per line). Only typed human prompts (including the ones typed in a project thread) and assistant text/thinking
(including thread replies posted with post_message) are kept; tool results, subagent hand-backs, system, result and rate-limit events are skipped. The message
time is the event's own `timestamp` (the original time), never `created_at` (ingest time: a replayed block
of history shares one value). Which sessions to read is decided by the caller (the command step).
"""
import argparse, glob, json, os, sys
from datetime import datetime

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
SKIPPED = {}          # reason -> count, reported at the end so a wrongly skipped prompt is never silent


def load_events(path):
    with open(path, encoding="utf-8") as f:
        text = f.read().strip()
    if not text:
        return []
    try:
        obj = json.loads(text)
    except ValueError:                                  # JSONL
        try:
            return [json.loads(line) for line in text.splitlines() if line.strip()]
        except ValueError:
            print(f"not a list_events JSON page: {path}", file=sys.stderr)
            sys.exit(2)
    if isinstance(obj, dict):
        if "ccr" not in obj and "data" not in obj:          # one bare event (a single-line JSONL file)
            return [obj]
        return list((obj.get("ccr", obj)).get("data") or [])
    return list(obj)


def _user_msg(uuid, ts, content, classify):
    """Apply the local extractor's prompt rules to one typed text; return a message dict or None."""
    if not isinstance(content, str) or not content.strip():
        return None
    text, skipped = classify({}, content)               # same rules as the local extractor
    if skipped:
        SKIPPED[skipped] = SKIPPED.get(skipped, 0) + 1
        return None
    if not (text or "").strip():
        return None
    return {"role": "user", "content": text, "thinking": "", "timestamp": ts, "uuid": uuid}


def _thread_messages(cc, classify):
    """Project-thread events carry no `origin` or `timestamp`: the typed text is in wake_envelope.messages.
    Keep only entries a person typed (from == "human" and person_typed); count every other entry."""
    out = []
    for m in (cc.get("wake_envelope") or {}).get("messages") or []:
        if not isinstance(m, dict):
            continue
        if m.get("from") != "human":
            SKIPPED["thread-non-human"] = SKIPPED.get("thread-non-human", 0) + 1
            continue
        if not m.get("person_typed") and m.get("role") != "initiator":      # a thread's opening message has role "initiator" instead
            SKIPPED["thread-not-typed"] = SKIPPED.get("thread-not-typed", 0) + 1
            continue
        uuid, ts = m.get("client_message_id") or m.get("id"), m.get("sent_at")
        if not uuid or not ts:
            SKIPPED["thread-no-id-or-time"] = SKIPPED.get("thread-no-id-or-time", 0) + 1
            continue
        msg = _user_msg(uuid, ts, m.get("body"), classify)
        if msg:
            out.append(msg)
    return out


def parse_event(ev, classify):
    """Return a list of message dicts (empty for anything that is not a typed prompt or assistant text).
    A list, because one project-thread event can carry several typed messages."""
    kind = next((k for k in ("user", "assistant") if isinstance(ev.get(k), dict)), None)
    if kind is None:
        SKIPPED["other-event"] = SKIPPED.get("other-event", 0) + 1     # system, result, rate-limit, notices: counted, not silent
        return []
    body = ev[kind]
    cc = body.get("internal_anthropic_catchall") or {}
    ts, uuid, msg = cc.get("timestamp"), body.get("uuid"), cc.get("message") or {}
    if kind == "user" and not cc.get("origin") and cc.get("wake_envelope"):
        return _thread_messages(cc, classify)
    if not ts or not uuid:
        SKIPPED["no-id-or-time"] = SKIPPED.get("no-id-or-time", 0) + 1
        return []
    if kind == "user":
        if (cc.get("origin") or {}).get("kind") != "human" or cc.get("isSynthetic"):
            SKIPPED["non-human"] = SKIPPED.get("non-human", 0) + 1     # tool results, subagent hand-backs, synthetic
            return []
        content = msg.get("content")
        if isinstance(content, list):                   # typed text plus attachments: keep the text blocks
            content = "".join(i.get("text", "") for i in content if isinstance(i, dict) and i.get("type") == "text")
        m = _user_msg(uuid, ts, content, classify)
        return [m] if m else []
    if cc.get("parent_tool_use_id"):
        return []
    thinking, text = "", ""
    blocks = msg.get("content") or []
    if isinstance(blocks, str):                         # same guard as the local extractor
        blocks = [{"type": "text", "text": blocks}]
    for item in blocks:
        if isinstance(item, dict):
            if item.get("type") == "thinking" and item.get("thinking"):
                thinking = item["thinking"]
            if item.get("type") == "text" and item.get("text"):
                text = item["text"]
            # A project-thread reply is a call to a post_message tool; its input.text is what the person reads.
            if (item.get("type") == "tool_use" and str(item.get("name", "")).endswith("post_message")
                    and isinstance(item.get("input"), dict) and item["input"].get("text")):
                text = item["input"]["text"]
    if not (thinking or text):
        return []
    return [{"role": "assistant", "content": text, "thinking": thinking, "timestamp": ts, "uuid": uuid}]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("events", nargs="+", help="event files, or folders of event files")
    ap.add_argument("--output-dir", required=True)
    ap.add_argument("--date")
    ap.add_argument("--after")
    ap.add_argument("--before")
    ap.add_argument("--stamp", default=datetime.now().strftime("%Y%m%d%H%M%S"),
                    help="export time in the file name, so every export is its own file")
    a = ap.parse_args()
    os.environ["KG_OUTPUT_DIR"] = a.output_dir          # chat_extractor_base reads this at import
    from extract_claude import _classify_user_string, _parse_ts
    from chat_extractor_base import (get_output_path, write_atomic, write_markdown_header,
                                     write_message_block, format_timestamp, split_file_if_oversized)
    files = []
    for p in a.events:
        files += sorted(glob.glob(os.path.join(p, "**", "*.json*"), recursive=True)) if os.path.isdir(p) else [p]
    by_date, seen = {}, set()
    for fp in files:
        for ev in load_events(fp):
            for m in parse_event(ev, _classify_user_string):
                if m["uuid"] in seen:
                    continue
                seen.add(m["uuid"])
                d = m["timestamp"][:10]
                if (a.date and d != a.date) or (a.after and d < a.after) or (a.before and d > a.before):
                    continue
                by_date.setdefault(d, []).append(m)
    written = []
    for d, msgs in sorted(by_date.items()):
        msgs.sort(key=lambda m: (_parse_ts(m["timestamp"]) or 0, m["timestamp"]))
        out = get_output_path(f"{d}-claude-cloud-{a.stamp}.md")
        def _w(f, _m=msgs, _d=d):
            write_markdown_header(f, "Claude Code (cloud)", len(_m), _d)
            for i, m in enumerate(_m, 1):
                write_message_block(f, i, m["role"], format_timestamp(m["timestamp"]),
                                    m["content"], m["thinking"], uuid=m["uuid"])
        write_atomic(out, _w)
        written += split_file_if_oversized(out) or [out]
    for p in written:
        print(f"wrote {p}")
    if SKIPPED:
        print("NOTE: skipped non-prompt user records: " + ", ".join(f"{r}={n}" for r, n in sorted(SKIPPED.items())))
    print(f"cloud export: {sum(len(v) for v in by_date.values())} messages on {len(by_date)} day(s)")


if __name__ == "__main__":
    main()
