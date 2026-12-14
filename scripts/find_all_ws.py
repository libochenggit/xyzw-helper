import re

f = 'E:/kaifa/mysecond/xyzw_web_helper-main/src/xyzw/index.js'
with open(f, 'r', encoding='utf-8') as fh:
    c = fh.read()

# 找所有真正的 WS 协议命令: a_b 格式,但排除 c_ 开头的 UI 事件,也排除大写枚举值
all_cmds = set(re.findall(r'["\']([a-z]+_[a-z_]+)["\']', c, re.I))
print(f"Total found: {len(all_cmds)}")

# 过滤:排除 c_ (UI事件),排除纯下划线后缀,排除已知前端事件
ws_cmds = sorted([
    x for x in all_cmds
    if not x.lower().startswith('c_')
    and not x.lower().startswith('ui_')
    and len(x) > 5  # 最短至少 card_xxx 格式
])
print(f"\nReal WS protocol cmds ({len(ws_cmds)}):")
for x in ws_cmds:
    print(f"  {x}")
