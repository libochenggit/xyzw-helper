import re

f = 'E:/kaifa/mysecond/xyzw_web_helper-main/src/xyzw/index.js'
with open(f, 'r', encoding='utf-8') as fh:
    c = fh.read()

# 找所有小写的 xxx_xxx 格式 cmd
all_lower_cmds = set(re.findall(r'"([a-z]+_[a-z_]+)"', c))

# 过滤:只保留像协议命令的,排除 UI 事件和枚举
protocol_cmds = sorted([
    x for x in all_lower_cmds
    if not x.startswith('c_')  # 排除 UI 事件
    and not x.startswith('ui_')
    and len(x) > 6
    and not any(x.startswith(p) for p in ['login_', 'sdk_', 'policy_', 'debug_'])
])
print(f"Total likely WS protocol cmds: {len(protocol_cmds)}")

# 找福利/卡/特权相关
keywords = ['card', 'benefit', 'privilege', 'welfare', 'vip', 'shop', 'buy', 'store', 'reward', 'claim', 'pack', 'gift']
print(f"\n=== 包含 ({'|'.join(keywords)}) 的命令 ===")
for x in protocol_cmds:
    if any(k in x for k in keywords):
        print(f"  {x}")
