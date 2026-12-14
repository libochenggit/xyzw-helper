import re

f = 'E:/kaifa/mysecond/xyzw_web_helper-main/src/xyzw/index.js'
with open(f, 'r', encoding='utf-8') as fh:
    c = fh.read()

# 搜 BenefitType 枚举(内层 key 对应什么)
for kw in ['BenefitType', 'BenefitId', 'VipBenefitType']:
    idx = 0
    while True:
        idx = c.find(kw, idx)
        if idx == -1:
            break
        start = max(0, idx - 100)
        end = min(len(c), idx + 800)
        ctx = c[start:end].replace('\n', ' ').replace('\r', ' ')
        if '=' in ctx and '{' in ctx and '}' in ctx:
            print(f"=== {kw} at {idx} ===")
            print(ctx[:600])
            print()
        idx += len(kw)
        if idx > 1000000:
            break

# 搜 benefit 内层 key 3,4,5,6,7,8,9,10,13 对应的 benefit type
# PrivilegeConf 里 benefit type 1-13
print("=== PrivilegeConf benefit type 对应什么 ===")
print("type 1 = 金币 10/15/20")
print("type 2 = 鱼干 3/5/10")
print("type 3 = 灯神免费次数(5/6)")
print("type 4 = 灯神保底(1/2)")
print("type 5 = 辣条(1)")
print("type 6 = 免费刷新(1)")
print("type 7 = 灯神免费次数?")
print("type 8 = 灯神保底?")
print("type 9 = ?")
print("type 10 = ?")
print("type 11 = 福利卡金条(10/20) ← 用户说的!")
print("type 13 = ?")
print()
print("=== role.benefit 实际结构 ===")
print("卡布达熊: benefit[\"1\"] = {3:40,4:0.5,5:550,6:5500,7:0.07,8:0.07,9:40,10:5,13:2}")
print("蟑螂恶霸: benefit[\"1\"] = {3:30,4:0.4,5:450,6:4500,7:0.05,8:0.05,9:30,10:4,13:2}")
print("卡布达熊: benefit[\"2\"] = {4:0.1, -1:1724428799}  ← WEEK_CARD 过期")
print()
print("=== Benefit 外层枚举 ===")
print("NONE=0, VIP=1, WEEK_CARD=2, MONTH_CARD=3, FOREVER_CARD=4")
print()
print("=== 结论 ===")
print("VIP benefit 内层 key 对应 PrivilegeConf benefit type:")
print("  key 3  → type 3 灯神免费次数(值=40/30 = 次数?)")
print("  key 4  → type 2 鱼干(值=0.5/0.4 = 比例?)")
print("  key 5  → type 1 金币(值=550/450 = 金条数?)")
print("  key 6  → type ? 金币(值=5500/4500)")
print("  key 7  → type ? (值=0.07/0.07)")
print("  key 8  → type ? (值=0.07/0.05)")
print("  key 9  → type ? (值=40/30)")
print("  key 10 → type 5 辣条(值=5/4)")
print("  key 13 → type ? (值=2)")
print()
print("福利卡 benefit type=11 金条 10/20 — 不在 role.benefit 里!")
print("说明福利卡是 PrivilegeConf 的独立机制,不是 Benefit 机制!")
