import re

f = 'E:/kaifa/mysecond/xyzw_web_helper-main/src/xyzw/index.js'
with open(f, 'r', encoding='utf-8') as fh:
    c = fh.read()

# 找 c_clickClaimCardReward 附近 5000 chars 的所有 WS cmd 字符串
idx = c.find('c_clickClaimCardReward')
if idx >= 0:
    print(f"=== c_clickClaimCardReward context at {idx} ===")
    ctx = c[max(0, idx-3000):min(len(c), idx+8000)]
    # 找所有 a_b 格式的 cmd
    cmds = sorted(set(re.findall(r'["\']([a-z]+_[a-z_]+)["\']', ctx, re.I)))
    print(f"All WS cmds in context ({len(cmds)}):")
    for x in cmds:
        print(f"  {x}")

# 同样找 c_clickBuyCard
idx2 = c.find('c_clickBuyCard')
if idx2 >= 0:
    print(f"\n=== c_clickBuyCard context at {idx2} ===")
    ctx2 = c[max(0, idx2-3000):min(len(c), idx2+8000)]
    cmds2 = sorted(set(re.findall(r'["\']([a-z]+_[a-z_]+)["\']', ctx2, re.I)))
    print(f"All WS cmds ({len(cmds2)}):")
    for x in cmds2:
        print(f"  {x}")
