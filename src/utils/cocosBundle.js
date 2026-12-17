/**
 * 读取游戏 CDN 上 Cocos Creator 远程资源包（remote/<bundle>/）里的 JSON 资源。
 *
 * 资源包清单：remote/<bundle>/config.<ver>.json，其中
 *   paths[id]  = [资源名, 类型序号]
 *   uuids[id]  = 22 位压缩 uuid
 *   versions.import = [id, 文件版本, id, 文件版本, ...]
 * 资源文件：remote/<bundle>/<importBase>/<uuid 前两位>/<uuid>.<文件版本>.json
 */

const BASE64_KEYS =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const BASE64_VALUES = Object.fromEntries(
  [...BASE64_KEYS].map((c, i) => [c, i]),
);
const HEX = "0123456789abcdef";
const UUID_TEMPLATE = "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx".split("");
const UUID_SLOTS = UUID_TEMPLATE.map((c, i) => (c === "-" ? -1 : i)).filter(
  (i) => i >= 0,
);

/**
 * 还原 Cocos 压缩的 22 位 uuid（与引擎 decodeUuid 相同算法）。
 * @param {string} compressed 压缩 uuid
 * @returns {string} 标准 uuid；非 22 位时原样返回
 */
export function decodeCocosUuid(compressed) {
  if (typeof compressed !== "string" || compressed.length !== 22) {
    return compressed;
  }
  const out = [...UUID_TEMPLATE];
  out[0] = compressed[0];
  out[1] = compressed[1];
  for (let i = 2, j = 2; i < 22; i += 2) {
    const lhs = BASE64_VALUES[compressed[i]];
    const rhs = BASE64_VALUES[compressed[i + 1]];
    out[UUID_SLOTS[j++]] = HEX[lhs >> 2];
    out[UUID_SLOTS[j++]] = HEX[((lhs & 3) << 2) | (rhs >> 4)];
    out[UUID_SLOTS[j++]] = HEX[rhs & 0xf];
  }
  return out.join("");
}

/** 是否为资源包清单 */
export function isBundleManifest(data) {
  return Boolean(
    data &&
    typeof data === "object" &&
    data.paths &&
    Array.isArray(data.uuids) &&
    data.versions,
  );
}

/**
 * 在清单里按资源名找到 import JSON 的完整地址。
 * @param {string} bundleBase 资源包根地址（.../remote/<bundle>）
 * @param {object} manifest 资源包清单
 * @param {string} assetName 资源名（paths 里的名称）
 * @returns {string|null} 资源地址；找不到时为 null
 */
export function resolveBundleAssetUrl(bundleBase, manifest, assetName) {
  const entry = Object.entries(manifest.paths || {}).find(
    ([, info]) => Array.isArray(info) && info[0] === assetName,
  );
  if (!entry) return null;
  const id = Number(entry[0]);
  const uuid = decodeCocosUuid(manifest.uuids[id]);
  if (!uuid) return null;
  const importVersions = manifest.versions?.import || [];
  let fileVer = null;
  for (let i = 0; i + 1 < importVersions.length; i += 2) {
    if (Number(importVersions[i]) === id) fileVer = importVersions[i + 1];
  }
  const importBase = manifest.importBase || "import";
  const suffix = fileVer ? `.${fileVer}` : "";
  return `${bundleBase}/${importBase}/${uuid.slice(0, 2)}/${uuid}${suffix}.json`;
}

/**
 * 从序列化的 JsonAsset 文件里取出指定特征的对象（深度优先，限制深度）。
 * @param {unknown} data 资源文件内容
 * @param {(obj: object) => boolean} match 判断是否为目标对象
 * @returns {object|null} 目标对象
 */
export function findInAsset(data, match, maxDepth = 8) {
  const visit = (node, depth) => {
    if (!node || typeof node !== "object" || depth > maxDepth) return null;
    if (!Array.isArray(node) && match(node)) return node;
    for (const value of Object.values(node)) {
      const found = visit(value, depth + 1);
      if (found) return found;
    }
    return null;
  };
  return visit(data, 0);
}
