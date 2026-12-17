import {
  Alarm,
  Archive,
  ArrowUpCircle,
  ChatbubbleEllipsesSharp,
  Cube,
  Home,
  Layers,
  LockOpen,
  PersonCircle,
} from "@vicons/ionicons5";
import { isNowInLegionWarTime } from "@/utils/clubBattleUtils";

/**
 * 全站导航（侧边栏与手机抽屉共用）。
 * visible: 可选，返回 false 时隐藏（例如只在盐场开放时显示的入口）。
 */
export const navGroups = [
  {
    title: "常用",
    items: [
      { to: "/admin/dashboard", label: "首页", icon: Home },
      { to: "/tokens", label: "Token管理", icon: PersonCircle },
      { to: "/admin/game-features", label: "游戏功能", icon: Cube },
    ],
  },
  {
    title: "批量",
    items: [
      { to: "/admin/automation", label: "自动托管", icon: Alarm },
      { to: "/admin/batch-daily-tasks", label: "批量日常", icon: Layers },
      { to: "/admin/PushingLevels", label: "主线推关", icon: ArrowUpCircle },
      {
        to: "/admin/legion-war",
        label: "实时盐场",
        icon: LockOpen,
        visible: () => isNowInLegionWarTime(),
      },
    ],
  },
  {
    title: "工具",
    items: [
      { to: "/admin/backup", label: "备份恢复", icon: Archive },
      {
        to: "/admin/message-test",
        label: "消息测试",
        icon: ChatbubbleEllipsesSharp,
      },
    ],
  },
];

/** 当前路由对应的导航标题（手机顶栏显示用）。 */
export function findNavLabel(path) {
  for (const group of navGroups) {
    for (const item of group.items) {
      if (path === item.to || path.startsWith(`${item.to}/`)) return item.label;
    }
  }
  return "";
}
