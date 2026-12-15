import urllib.request, json, re
base = "https://positive-communication-production-2573197c.up.railway.app"
req = urllib.request.Request(f"{base}/api/logs?limit=9999", headers={"x-api-key": "lbcabc123xyz789"})
logs = json.loads(urllib.request.urlopen(req, timeout=15).read())
print(f"Total logs: {len(logs)}")

# 服务器重启次数
boots = [l for l in logs if "已注册" in l.get("message","")]
print(f"\n=== 服务器启动次数: {len(boots)} ===")
for m in boots:
    print(f"  [{m['ts']}] {m['message'][:100]}")

# 日常完成汇总 - 按启动周期分组
print("\n=== 全部日常完成 (按时间) ===")
done = [l for l in logs if "日常完成" in l.get("message","")]
for m in done:
    print(f"  [{m['ts']}] {m['message']}")

# 呱呱蛙全量日志
print("\n=== 呱呱蛙全量日志 ===")
frog = [l for l in logs if "呱呱蛙" in l.get("message","")]
for m in frog:
    print(f"  [{m['ts']}] {m['message'][:180]}")

# 呱呱蛙的失败原因
print("\n=== 呱呱蛙失败详情 ===")
frog_fail = [l for l in logs if "呱呱蛙" in l.get("message","") and "SKIP" not in l.get("message","") and "OK" not in l.get("message","") and "日常完成" not in l.get("message","") and "连接" not in l.get("message","") and "token" not in l.get("message","").lower()]
for m in frog_fail[:20]:
    print(f"  [{m['ts']}] {m['message'][:200]}")

# 呱呱蛙的 SKIP
print("\n=== 呱呱蛙 SKIP ===")
frog_skip = [l for l in logs if "呱呱蛙" in l.get("message","") and "SKIP" in l.get("message","")]
for m in frog_skip:
    print(f"  {m['message'][:180]}")

# 呱呱蛙的 OK 中的签到类
print("\n=== 呱呱蛙 签到类(OK + SKIP) ===")
for l in logs:
    msg = l.get("message","")
    if "呱呱蛙" in msg and any(k in msg for k in ["福利签到", "俱乐部签到", "每日礼包", "免费福利卡", "card_claim", "carddebug"]):
        print(f"  {msg[:180]}")

# 统计:每次 cron 跑了几个 token
print("\n=== 每次启动周期内跑完的 token 数 ===")
# 按启动时间分段
if len(boots) >= 2:
    for i in range(len(boots)-1):
        start_ts = boots[i]["ts"]
        end_ts = boots[i+1]["ts"]
        period_done = [d for d in done if start_ts <= d["ts"] < end_ts]
        names = set()
        for d in period_done:
            m = re.match(r"^\[([^\]]+)-\d+-\d+\]", d["message"])
            if m: names.add(m.group(1))
        print(f"  [{start_ts} ~ {end_ts}] 跑完 {len(names)} 个: {sorted(names)}")
    # 最后一段
    last_start = boots[-1]["ts"]
    period_done = [d for d in done if d["ts"] >= last_start]
    names = set()
    for d in period_done:
        m = re.match(r"^\[([^\]]+)-\d+-\d+\]", d["message"])
        if m: names.add(m.group(1))
    print(f"  [{last_start} ~ now] 跑完 {len(names)} 个: {sorted(names)}")
