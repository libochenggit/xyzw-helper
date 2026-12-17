/**
 * 托管账号：直接读取服务器上的 BIN 目录（与网站「从服务器同步账号」用的是同一份）。
 * 每次执行前用 BIN 换取新的角色 Token（缓存 30 分钟），避免 Token 过期。
 */
import fs from "node:fs";
import path from "node:path";
import { getTokenId, transformToken } from "@/utils/token";

// 文件名格式：bin-{服}服-{角色序号}-{roleId}-{名称}.bin
const BIN_NAME_RE = /^bin-.*?服-[0-2]-(\d{6,12})-(.*)\.bin$/;
const TOKEN_TTL_MS = 30 * 60 * 1000;

const toArrayBuffer = (buf) =>
  buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);

export function createAccountSource(binDir, logger) {
  const tokenCache = new Map(); // id -> { token, at }

  /** 读取 BIN 列表（每次调用都重新读，网站上新增/替换 BIN 后无需重启服务） */
  const list = () => {
    let files = [];
    try {
      const manifest = JSON.parse(
        fs.readFileSync(path.join(binDir, "index.json"), "utf8"),
      );
      files = Array.isArray(manifest.files) ? manifest.files : [];
    } catch {
      files = fs.readdirSync(binDir).filter((f) => f.endsWith(".bin"));
    }
    const accounts = [];
    for (const file of files) {
      if (
        typeof file !== "string" ||
        file.includes("/") ||
        !file.endsWith(".bin")
      )
        continue;
      const full = path.join(binDir, file);
      if (!fs.existsSync(full)) continue;
      const bin = toArrayBuffer(fs.readFileSync(full));
      const match = file.match(BIN_NAME_RE);
      const roleId = match ? match[1] : "";
      accounts.push({
        id: getTokenId(bin),
        roleId,
        name: match ? match[2] : file.replace(/\.bin$/, ""),
        file,
        bin,
      });
    }
    return accounts;
  };

  /** 取可用的角色 Token（过期或强制时用 BIN 重新换取） */
  const getRoleToken = async (account, force = false) => {
    const cached = tokenCache.get(account.id);
    if (!force && cached && Date.now() - cached.at < TOKEN_TTL_MS)
      return cached.token;
    const token = await transformToken(account.bin);
    tokenCache.set(account.id, { token, at: Date.now() });
    logger?.info(`${account.name}: 已用 BIN 换取新的登录 Token`);
    return token;
  };

  const invalidate = (accountId) => tokenCache.delete(accountId);

  return { list, getRoleToken, invalidate };
}
