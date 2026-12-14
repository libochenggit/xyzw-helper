import urllib.request, json
base = "https://positive-communication-production-2573197c.up.railway.app"
req = urllib.request.Request(f"{base}/api/logs?limit=9999", headers={"x-api-key": "lbcabc123xyz789"})
logs = json.loads(urllib.request.urlopen(req, timeout=15).read())
print(f"Total logs: {len(logs)}")

# 1. 签到类命令
print("\n=== 签到类 (signin/discount/card_claimreward) ===")
for label in ["福利签到", "俱乐部签到", "每日礼包", "免费福利卡", "carddebug"]:
    matches = [l for l in logs if label in l.get("message", "")]
    print(f"  '{label}': {len(matches)} 条")
    for m in matches[:5]:
        print(f"    {m['message'][:150]}")

# 2. 呱呱蛙
print("\n=== 呱呱蛙 ===")
frog = [l for l in logs if "呱呱蛙" in l.get("message", "")]
print(f"  {len(frog)} 条")
for m in frog[:10]:
    print(f"  {m['message'][:150]}")

# 3. 所有跑了的 token
print("\n=== 跑了的 token (去重) ===")
runtokens = set()
for l in logs:
    msg = l.get("message", "")
    # 匹配 [名字-num-id]
    import re
    m = re.match(r"^\[([^\]]+)-\d+-\d+\]", msg)
    if m:
        runtokens.add(m.group(1))
print(f"  共 {len(runtokens)} 个 token 跑了: {sorted(runtokens)}")

# 4. card_claimreward 相关
print("\n=== card_claimreward 全部 ===")
for l in logs:
    if "card" in l.get("message", "").lower() or "claimreward" in l.get("message", "").lower():
        print(f"  {l['message'][:200]}")
