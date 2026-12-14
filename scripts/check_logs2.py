import urllib.request, json
base = "https://positive-communication-production-2573197c.up.railway.app"
req = urllib.request.Request(f"{base}/api/logs?limit=9999", headers={"x-api-key": "lbcabc123xyz789"})
logs = json.loads(urllib.request.urlopen(req, timeout=15).read())
print(f"Total logs: {len(logs)}")

# 找所有含 "呱呱蛙" 的日志
print("\n=== 呱呱蛙全部日志 ===")
frog = [l for l in logs if "呱呱蛙" in l.get("message", "")]
print(f"共 {len(frog)} 条")
for m in frog:
    print(f"  [{m.get('ts','')}] {m['message'][:180]}")

# 找服务器启动/重启标记
print("\n=== 服务器启动/重启 ===")
boot_markers = [l for l in logs if any(k in l.get("message", "") for k in ["启动中", "就绪", "Supabase", "已注册", "后端占用", "将执行于"])]
for m in boot_markers:
    print(f"  [{m.get('ts','')}] {m['message'][:180]}")

# 找 "日常完成" 汇总
print("\n=== 日常完成汇总 ===")
done = [l for l in logs if "日常完成" in l.get("message", "")]
for m in done:
    print(f"  [{m.get('ts','')}] {m['message'][:180]}")

# 所有跑了的 token(去重)
import re
runtokens = set()
for l in logs:
    msg = l.get("message", "")
    m = re.match(r"^\[([^\]]+)-\d+-\d+\]", msg)
    if m:
        runtokens.add(m.group(1))
print(f"\n=== 跑了的 token ({len(runtokens)} 个) ===")
print(sorted(runtokens))
