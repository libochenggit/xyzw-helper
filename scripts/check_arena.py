import urllib.request, json, re
base = "https://positive-communication-production-2573197c.up.railway.app"
req = urllib.request.Request(f"{base}/api/logs?limit=9999", headers={"x-api-key": "lbcabc123xyz789"})
logs = json.loads(urllib.request.urlopen(req, timeout=15).read())

print(f"总日志: {len(logs)}")
print("\n=== 服务器重启次数 ===")
boots = [l for l in logs if "已注册" in l.get("message","") and "定时任务" in l["message"]]
print(f"  {len(boots)} 次")
for m in boots[:3]: print(f"  [{m['ts']}]")
if len(boots) > 3: print(f"  ... (每 5 分钟一次)")

print("\n=== 真正执行任务的日志 (过滤掉注册) ===")
real = [l for l in logs if "定时任务" not in l.get("message","") and ("竞技场" in l.get("message","") or "area" in l.get("message","").lower())]
if not real:
    print("  没有!cron 每次触发都因为容器被杀来不及跑")
else:
    for m in real[:30]:
        print(f"  [{m['ts']}] {m['message'][:180]}")

print("\n=== 所有 task/run 触发日志 ===")
triggers = [l for l in logs if "run" in l.get("message","").lower() or "触发" in l.get("message","") or "开始执行" in l.get("message","")]
for m in triggers[:30]:
    print(f"  [{m['ts']}] {m['message'][:150]}")

# 看看 runAutoArena 函数
print("\n=== runAutoArena 后端代码位置 ===")
import subprocess
result = subprocess.run(["grep", "-n", "runAutoArena", "render-backend/server.js"], capture_output=True, text=True, cwd=r"E:\kaifa\mysecond\xyzw_web_helper-main")
print(result.stdout)
