import re

f = 'E:/kaifa/mysecond/xyzw_web_helper-main/src/xyzw/index.js'
with open(f, 'r', encoding='utf-8') as fh:
    c = fh.read()

# 找所有可能的 WS cmd: a_b 格式
cmds = set(re.findall(r'["\']([a-z]+_[a-z_]+)["\']', c, re.I))
print(f"Total possible cmds: {len(cmds)}")

# 找 welfare/privilege/card/benefit 相关
interesting = sorted([
    x for x in cmds
    if any(k in x.lower() for k in ['welfare', 'privilege', 'benefit'])
])
print(f"\nWelfare/privilege/benefit cmds ({len(interesting)}):")
for x in interesting:
    print(f"  {x}")

# 再试找 card 相关
card_cmds = sorted([x for x in cmds if 'card' in x.lower()])
print(f"\nCard cmds ({len(card_cmds)}):")
for x in card_cmds:
    print(f"  {x}")

# 找所有带 claim 的
claim_cmds = sorted([x for x in cmds if 'claim' in x.lower()])
print(f"\nClaim cmds ({len(claim_cmds)}):")
for x in claim_cmds:
    print(f"  {x}")

# 找所有带 reward 的
reward_cmds = sorted([x for x in cmds if 'reward' in x.lower()])
print(f"\nReward cmds ({len(reward_cmds)}):")
for x in reward_cmds:
    print(f"  {x}")
