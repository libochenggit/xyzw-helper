import re

f = 'E:/kaifa/mysecond/xyzw_web_helper-main/src/xyzw/index.js'
with open(f, 'r', encoding='utf-8') as fh:
    c = fh.read()

for kw in ['FOREVER_CARD', 'MONTH_CARD', 'WEEK_CARD', 'GET_CARD', 'c_clickClaimCardReward', 'c_clickBuyCard']:
    idx = 0
    found = 0
    while True:
        idx = c.find(kw, idx)
        if idx == -1:
            break
        found += 1
        start = max(0, idx - 150)
        end = min(len(c), idx + 250)
        ctx = c[start:end]
        ctx = ctx.replace('\n', ' ').replace('\r', ' ')
        print(f"=== {kw} (occurrence {found} at {idx}) ===")
        print(ctx)
        print()
        idx += len(kw)
        if found >= 3:
            break
