import urllib.request, json, re
base = "https://positive-communication-production-2573197c.up.railway.app"
req = urllib.request.Request(f"{base}/api/logs?limit=9999", headers={"x-api-key": "lbcabc123xyz789"})
logs = json.loads(urllib.request.urlopen(req, timeout=15).read())
print(f"Total logs: {len(logs)}")

# 时间范围
times = sorted([l.get("ts", "") for l in logs if l.get("ts")])
print(f"最早: {times[0] if times else 'N/A'}")
print(f"最新: {times[-1] if times else 'N/A'}")

# 所有跑过的 token(全部历史)
runtokens = set()
for l in logs:
    msg = l.get("message", "")
    m = re.match(r"^\[([^\]]+)-\d+-\d+\]", msg)
    if m:
        runtokens.add(m.group(1))
print(f"\n=== 本次日志窗口内跑过的 token ({len(runtokens)} 个) ===")
print(sorted(runtokens))

# 呱呱蛙相关 (包括 run/error/任何)
print("\n=== 呱呱蛙 相关 ===")
for l in logs:
    msg = l.get("message", "")
    if "呱" in msg or "frog" in msg.lower() or "664420489" in msg:
        print(f"  [{l.get('ts','')}] {msg[:200]}")
if not any("呱" in l.get("message","") or "664420489" in l.get("message","") for l in logs):
    print("  (完全没有!)")

# 检查:跑完 9 个之后有没有 "服务器重启" / "启动" 标记
print("\n=== 9th token 完成(蟑螂恶霸 03:08:33)之后的日志 ===")
after_9th = [l for l in logs if l.get("ts","") > "2026-12-14T03:08:33"]
print(f"  共 {len(after_9th)} 条")
for m in after_9th[-20:]:
    print(f"  [{m.get('ts','')}] {m['message'][:150]}")
