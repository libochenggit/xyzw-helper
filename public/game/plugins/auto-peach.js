/*
蟠桃园自动布阵行动V2 反混淆版本
功能清单(全部默认开启):
1.自动进入蟠桃园战场
2.自动上车、保护车辆
3.自动寻敌攻击，优先护车
4.自动拾取地图掉落道具
5.自动使用车辆道具
6.自动布阵(读取主阵容，进战场/复活自动重布)
7.死亡等待复活，复活完成自动布阵进场
*/
(function () {
    'use strict';

    // localStorage存储key，保存面板位置
    const STORAGE_KEY_PANEL_POS = 'lp-smart-panel-v2-pos-v2';
    const STORAGE_KEY_ENABLE = '__peach_auto_deploy_v2_enabled';

    // ========== 全局配置 时间/策略 ==========
    const CONFIG = {
        tickMs: 800,                // 主循环间隔ms
        enterCooldownMs: 10000,     // 进场冷却
        battleCooldownMs: 2200,     // 战斗攻击冷却
        moveCooldownMs: 3200,       // 移动冷却
        pickCooldownMs: 2600,       // 拾取冷却
        useItemCooldownMs: 5000,    // 使用道具冷却
        deployCooldownMs: 5000,     // 布阵冷却
        deployEnterDelayMs: 1200,   // 布阵完成后延迟进场
        reviveReadyGraceMs: 88000, // 复活就绪容错缓冲
        attackRange: 1,             // 攻击判定距离
        maxRetries: 3,              // 最大重试次数
        debug: true,
        verboseLog: false,
        strategy: {
            autoEnter: true,        // 自动进入蟠桃园战场
            autoGetOnCar: true,     // 自动上车
            autoAttack: true,       // 自动寻敌攻击
            autoPickItem: true,     // 自动拾取道具
            autoUseCarItem: true,   // 使用车辆道具
            protectCar: true,       // 护车
            autoOpenDeploy: true,   // 自动布阵
            useMainTeam: true,      // 使用主阵容
            carDistance: 3,         // 护车判定距离
            priorityTarget: "nearCar" // nearCar优先护车 / onCar优先车上敌人 / nearest最近敌人
        }
    };

    // ========== 运行状态池 ==========
    const STATE = {
        running: true,                  // ✅脚本默认直接启动运行，不需要手动点开关
        lastEnter: 0,
        lastBattle: 0,
        lastMove: 0,
        lastPick: 0,
        lastUseItem: 0,
        lastDeployOpen: 0,
        lastForcedDeployAt: 0,

        currentCar: null,

        battleCount: 0,
        moveCount: 0,
        pickCount: 0,
        useItemCount: 0,
        deployCount: 0,

        deployPending: false,
        deployReady: false,
        deployBattlefieldId: "",
        lastSeenBattlefieldId: "",
        lastDeploySignature: "", // 阵容签名，避免重复布阵

        deathCount: 0,
        wasDead: false,
        lastReviveSeconds: 0,
        lastDeathAt: 0,
        reviveDeadlineAt: 0,
        reviveReadyAt: 0,
        deployAfterRevivePending: false,

        errorCount: 0,
        lastError: "",

        enterPending: false,
        enterRetryCount: 0,

        lastSnapshot: null,
        taskLog: [] // 运行日志，最多保存100条
    };

    // ========= UI面板状态 =========
    const UI_STATE = {
        root: null,
        statusEl: null,
        logEl: null,
        minimized: true,
        drag: null,
        moved: false,
        suppressClick: false
    };

    // ========== 游戏模块映射：通过__require加载游戏内部模块 ==========
    const MODULE_ALIAS = {
        ModuleManager: ["ModuleManager", "../modules/ModuleManager"],
        Configs: ["Configs", "../../../launcher/config/Configs", "../../../../launcher/config/Configs"],
        Types: ["types-legion-payload", "./types-legion-payload", "../../modules/legionPayload/types-legionPayload"],
        LPSignal: ["LPSignal", "../../modules/legionPayload/LPSignal"],
        DateUtil: ["DateUtil", "../core/utils/DateUtil"],
        ServerData: ["ServerData", "../orange/data/ServerData"]
    };

    /**
     * 加载游戏内部模块，遍历候选路径，调用window.__require
     * @param {string} aliasKey MODULE_ALIAS的key
     * @returns {any|null} module实例
     */
    function loadGameModule(aliasKey) {
        if (!window.__require) return null;
        const candidates = MODULE_ALIAS[aliasKey] || [aliasKey];
        for (const path of candidates) {
            try {
                const mod = window.__require(path);
                if (mod) return mod;
            } catch (e) {
                // 模块加载失败忽略
            }
        }
        return null;
    }

    /** 获取服务端时间，降级本地Date.now */
    function getServerTime() {
        const DateUtil = loadGameModule("DateUtil");
        const srvTime = DateUtil?.default?.serverTime ?? DateUtil?.serverTime;
        return typeof srvTime === "number" ? srvTime : Date.now();
    }

    /** 获取核心游戏对象 ModuleManager / Configs / Types */
    function getCoreGameObj() {
        const ModuleManager = loadGameModule("ModuleManager");
        const Configs = loadGameModule("Configs");
        const Types = loadGameModule("Types");
        if (ModuleManager && Configs) {
            return { ModuleManager, Configs, Types: Types || {} };
        }
        return null;
    }

    /** 获取蟠桃园战场模块 LEGION_PAYLOAD */
    function getPayloadModule() {
        const core = getCoreGameObj();
        if (!core?.Configs?.ModuleType) return null;
        try {
            return core.ModuleManager.GET_MODULE(core.Configs.ModuleType.LEGION_PAYLOAD);
        } catch (e) {
            return null;
        }
    }

    // ========== 日志工具 ==========
    function logError(...args) {
        STATE.errorCount++;
        STATE.lastError = args.map(x => String(x?.message || x)).join(" ");
        pushLog("error", STATE.lastError);
    }

    /** 写入运行日志，最多保留100条 */
    function pushLog(type, message, data) {
        STATE.taskLog.unshift({
            at: new Date().toLocaleTimeString(),
            type,
            message,
            data
        });
        if (STATE.taskLog.length > 100) {
            STATE.taskLog.length = 100;
        }
        refreshUIPanel();
    }

    /** 判断是否冷却完成 */
    function isCooldownOk(lastTs, cooldownMs, nowTs) {
        return nowTs - lastTs >= cooldownMs;
    }

    /** 通用遍历，兼容数组 / 对象字典 */
    function forEachSafe(list, callback) {
        if (!list) return;
        if (typeof list.forEach === "function") {
            list.forEach(callback);
        } else if (Array.isArray(list)) {
            list.forEach(callback);
        } else if (typeof list === "object" && list !== null) {
            Object.keys(list).forEach(k => callback(list[k], k));
        }
    }

    /** 解析对象坐标 {x,y}，兼容position / pos / serverData.position */
    function parsePosition(obj) {
        const pos = obj?.position ?? obj?.pos ?? obj?.serverData?.position ?? obj;
        if (!pos) return null;
        const x = Number(pos.x);
        const y = Number(pos.y);
        return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
    }

    /** 安全读取对象多层key，优先obj[key]，其次obj.serverData[key] */
    function safeGet(obj, ...keys) {
        for (const k of keys) {
            const v = obj?.[k] ?? obj?.serverData?.[k];
            if (v != null && v !== "") return v;
        }
        return null;
    }

    /** 曼哈顿距离计算 */
    function getManhattanDistance(a, b) {
        const p1 = parsePosition(a);
        const p2 = parsePosition(b);
        if (!p1 || !p2) return Infinity;
        return Math.abs(p1.x - p2.x) + Math.abs(p1.y - p2.y);
    }

    /** 获取单位剩余复活秒数 */
    function getReviveRemaining(unit, now = getServerTime()) {
        const rt = Number(safeGet(unit, "reviveTime", "reviveSeconds", "remainReviveTime"));
        if (Number.isFinite(rt) && rt > 0) return Math.ceil(rt);

        const reviveAt = Number(safeGet(unit, "reviveAt", "reviveTimeAt"));
        if (!Number.isFinite(reviveAt) || reviveAt <= 0) return 0;

        const tNow = now > 1e12 ? now / 1000 : now;
        const tRevive = reviveAt > 1e12 ? reviveAt / 1000 : reviveAt;
        return Math.max(0, Math.ceil(tRevive - tNow));
    }

    /** 获取剩余复活倒计时(状态缓存版) */
    function getCachedReviveSec(now = getServerTime()) {
        if (STATE.reviveDeadlineAt) {
            return Math.max(0, Math.ceil((STATE.reviveDeadlineAt - now) / 1000));
        }
        return STATE.lastReviveSeconds || 0;
    }

    /** 设置复活就绪标记 */
    function markReviveReady(now = getServerTime()) {
        STATE.wasDead = false;
        STATE.deathCount = 0;
        STATE.reviveReadyAt = now;
    }

    /** 判断复活是否在缓冲窗口期内 */
    function isReviveGraceOk(now = getServerTime()) {
        return !!STATE.wasDead && (now - STATE.reviveReadyAt) <= CONFIG.reviveReadyGraceMs;
    }

    function clearDeadFlag() {
        STATE.wasDead = 0;
    }

    // ========== 战场数据获取封装 ==========
    function getBattlefield(mod = getPayloadModule()) {
        return mod?.lPWarData?.battlefield || null;
    }

    function getSelfUnit(bf = getBattlefield()) {
        return bf?.self || null;
    }

    /** 判断目标是否敌人：排除自己、友军、死亡单位 */
    function isEnemyTarget(selfUnit, targetUnit) {
        if (!selfUnit || !targetUnit) return false;
        const selfId = safeGet(selfUnit, "roleId", "id");
        const tarId = safeGet(targetUnit, "roleId", "id");
        if (selfId && tarId && selfId === tarId) return false;
        if (targetUnit.isDead || targetUnit.dead) return false;
        if (targetUnit.legionId !== undefined && selfUnit.legionId !== undefined && targetUnit.legionId === selfUnit.legionId) return false;
        if (targetUnit.campId !== undefined && selfUnit.campId !== undefined && targetUnit.campId === selfUnit.campId) return false;
        if (!parsePosition(targetUnit)) return false;
        return true;
    }

    /** 获取角色状态枚举 EMPayloadRoleState */
    function getRoleStateEnum() {
        const Types = loadGameModule("Types");
        return Types?.EMPayloadRoleState ?? Types?.default?.EMPayloadRoleState ?? null;
    }

    /** 判断单位是否空闲，可以移动/攻击（非死亡、非战斗、非观看、非拾取） */
    function isUnitFree(unit) {
        if (!unit || unit.isDead || unit.dead) return false;
        if (Number(unit.battleId) > 0) return false;
        const stEnum = getRoleStateEnum();
        const state = unit.state;
        if (stEnum) {
            if (state === stEnum.idle || state === stEnum.march) return true;
            if (state === stEnum.combat || state === stEnum.die || state === stEnum.watching || state === stEnum.pickItem) return false;
        }
        return state === "idle" || state === "march" || state === 0 || state === 1
            || (state !== "combat" && state !== "die" && state !== "watching" && state !== "pickItem" && !unit.inBattle && !unit.isCombat);
    }

    /** 判断角色是否已经在车上 */
    function isRoleOnCar(selfUnit, carUnit) {
        const rid = safeGet(selfUnit, "roleId", "id");
        if (!rid || !carUnit) return false;
        if (selfUnit.isOnCar) return true;
        if (carUnit.memberMap?.has?.(rid)) return true;
        const checkArr = [carUnit.friendQueue, carUnit.enemyQueue, carUnit.battleQueue, carUnit.members, carUnit.memberList];
        return checkArr.some(arr => Array.isArray(arr) && arr.some(x => safeGet(x, "roleId", "id") === rid));
    }

    /** 获取战场全部载具列表 */
    function getAllCars(bf) {
        const res = [];
        forEachSafe(bf?.carData, x => {
            if (x && !x.isEndMarch) res.push(x);
        });
        return res;
    }

    /** 获取战场全部角色 */
    function getAllRoles(bf) {
        const res = [];
        forEachSafe(bf?.roles || bf?.roleData || bf?.playerData, x => {
            if (x) res.push(x);
        });
        return res;
    }

    /** 获取地图全部掉落道具 */
    function getAllDropItems(bf) {
        const res = [];
        forEachSafe(bf?.itemData || bf?.items || bf?.dropItemData, x => {
            if (x && parsePosition(x)) res.push(x);
        });
        return res;
    }

    /** 寻找最近可用载具 */
    function findNearestCar(bf, selfUnit) {
        const cars = getAllCars(bf);
        if (!cars.length || !parsePosition(selfUnit)) return null;
        // 优先找自己已经在上面的车
        const myCar = cars.find(c => isRoleOnCar(selfUnit, c));
        if (myCar) return myCar;
        // 按距离排序取最近
        return cars
            .map(c => ({ car: c, dist: getManhattanDistance(selfUnit, c) }))
            .filter(x => Number.isFinite(x.dist))
            .sort((a, b) => a.dist - b.dist)[0]?.car || null;
    }

    /** 根据策略选择攻击目标 */
    function selectAttackTarget(bf, selfUnit, selfCar) {
        const allRoles = getAllRoles(bf);
        // 筛选合法敌人
        const candidates = allRoles.filter(r => {
            if (!isEnemyTarget(selfUnit, r)) return false;
            if (r.isDead || r.dead) return false;
            return isUnitFree(r);
        }).map(r => ({
            role: r,
            dist: getManhattanDistance(selfUnit, r),
            carDist: selfCar ? getManhattanDistance(r, selfCar) : Infinity,
            onCar: selfCar ? isRoleOnCar(r, selfCar) : !!r.isOnCar
        })).filter(x => x.dist <= CONFIG.attackRange);

        if (!candidates.length) return null;
        const strat = CONFIG.strategy.priorityTarget;
        if (strat === "onCar") {
            const oc = candidates.find(x => x.onCar);
            if (oc) return oc.role;
        }
        if (strat === "nearCar" && selfCar) {
            const nearCarList = candidates
                .filter(x => x.carDist <= CONFIG.strategy.carDistance)
                .sort((a, b) => a.carDist - b.carDist || a.dist - b.dist);
            if (nearCarList[0]) return nearCarList[0].role;
        }
        // 兜底：最近敌人
        candidates.sort((a, b) => a.dist - b.dist);
        return candidates[0].role;
    }

    /** 获取最近掉落道具 */
    function findNearestItem(bf, selfUnit) {
        const items = getAllDropItems(bf);
        return items
            .map(i => ({ item: i, dist: getManhattanDistance(selfUnit, i) }))
            .filter(x => Number.isFinite(x.dist))
            .sort((a, b) => a.dist - b.dist)[0]?.item || null;
    }

    function posObj(x, y) {
        return { x: Number(x), y: Number(y) };
    }

    /** 调用游戏寻路，生成移动路径点数组 */
    function buildMarchPath(mod, targetObj) {
        const bf = getBattlefield(mod);
        const selfPos = parsePosition(getSelfUnit(bf));
        const tPos = parsePosition(targetObj);
        if (!selfPos || !tPos) return null;
        if (selfPos.x === tPos.x && selfPos.y === tPos.y) return [];

        const mapMod = mod?.sourceMap || bf?.sourceMap;
        try {
            mapMod?.map?.refreshMarchData?.(selfPos.x, selfPos.y);
            if (typeof mapMod?.marchArr === "function") {
                const rawPath = (mapMod.marchArr(tPos.x, tPos.y) || [])
                    .reverse()[0]
                    .reverse()
                    .map(parsePosition)
                    .filter(Boolean);
                if (rawPath.length) {
                    const lastP = rawPath[rawPath.length - 1];
                    if (lastP.x !== tPos.x || lastP.y !== tPos.y) {
                        rawPath.push(tPos);
                    }
                    return rawPath.map(p => posObj(p.x, p.y));
                }
            }
        } catch (e) {
            //寻路异常静默
        }
        return [posObj(tPos.x, tPos.y)];
    }

    /** 执行移动；carId非空代表上车移动sendGetCar，否则普通sendMarch */
    function doMarch(mod, target, carId = 0) {
        const path = buildMarchPath(mod, target);
        if (!path) return false;
        if (path.length === 0) return true;
        if (carId && typeof mod.sendGetCar === "function") {
            mod.sendGetCar(carId, path);
        } else {
            if (typeof mod.sendMarch !== "function") return false;
            mod.sendMarch(path);
        }
        STATE.moveCount++;
        pushLog("ok", `移动到 ${parsePositionText(target)}，路径 ${path.length} 步`);
        return true;
    }

    /** 安全调用接口，捕获异常并打日志 */
    function safeCallApi(actionName, fn) {
        try {
            const res = fn();
            pushLog("ok", `${actionName} 已发送`);
            return res;
        } catch (e) {
            logError(`${actionName} 失败`, e);
            return null;
        }
    }

    /** 读取玩家主出战阵容信息 */
    function getMainBattleTeam() {
        const ModuleManager = loadGameModule("ModuleManager");
        const roleData = ModuleManager?.ROLE || null;
        const btMap = new Map();
        forEachSafe(roleData?.battleTeam, (item, idx) => {
            const heroId = Number(item?.heroId ?? item) || 0;
            const slot = Number(idx);
            if (heroId > 0 && Number.isFinite(slot)) {
                btMap.set(slot, heroId);
            }
        });
        return {
            battleTeam: btMap,
            lordWeaponId: Number(roleData?.lordWeaponId || 0) || 0,
            petUId: roleData?.petData?.petUId || roleData?.petUId || ""
        };
    }

    /** 生成阵容签名，用来判断是否需要重复提交布阵 */
    function makeDeploySignature(teamInfo) {
        if (!teamInfo.battleTeam.size) return "";
        const arr = [];
        teamInfo.battleTeam.forEach((heroId, slot) => arr.push(`${slot}:${heroId}`));
        arr.sort();
        return arr.join("|") + `|w:${teamInfo.lordWeaponId}|p:${teamInfo.petUId}`;
    }

    /** 执行自动布阵逻辑 */
    function doDeploy(mod = getPayloadModule(), force = false) {
        if (!mod) {
            pushLog("error", "未找到 LEGION_PAYLOAD 模块");
            return false;
        }
        if (!mod.sendSetBattleTeam && !mod?.deployData?.sendSetBattleTeam) {
            pushLog("error", "未找到蟠桃园保存布阵接口");
            return false;
        }
        const teamInfo = getMainBattleTeam();
        if (!teamInfo.battleTeam.size) {
            pushLog("error", "main team is empty, cannot deploy");
            return false;
        }
        const bf = getBattlefield(mod);
        const bfId = bf?.id || "";
        const sig = makeDeploySignature(teamInfo);

        if (!force && STATE.deployReady && STATE.deployBattlefieldId === bfId && STATE.lastDeploySignature === sig) {
            return true;
        }
        if (STATE.deployPending) return true;

        STATE.deployPending = true;
        STATE.deployReady = false;
        STATE.deployBattlefieldId = bfId;
        STATE.lastDeploySignature = sig;

        try {
            let promise;
            if (mod?.deployData?.dealDeploy) {
                promise = Promise.resolve(mod.deployData.dealDeploy(teamInfo.battleTeam, teamInfo.lordWeaponId, teamInfo.petUId))
                    .then(() => {
                        return mod.sendSetBattleTeam
                            ? mod.sendSetBattleTeam(teamInfo.battleTeam, teamInfo.lordWeaponId, teamInfo.petUId)
                            : mod.deployData.sendSetBattleTeam();
                    });
            } else {
                promise = mod.sendSetBattleTeam(teamInfo.battleTeam, teamInfo.lordWeaponId, teamInfo.petUId);
            }
            return Promise.resolve(promise)
                .then(() => {
                    STATE.deployCount++;
                    STATE.deployReady = true;
                    STATE.deployBattlefieldId = bfId;
                    pushLog("ok", `布阵已提交：${teamInfo.battleTeam.size} 个武将`);
                    refreshUIPanel();
                })
                .catch(err => {
                    STATE.deployReady = false;
                    STATE.lastDeploySignature = "";
                    logError("布阵失败", err);
                })
                .finally(() => {
                    STATE.deployPending = false;
                }), true;
        } catch (e) {
            STATE.deployPending = false;
            STATE.deployReady = false;
            STATE.lastDeploySignature = "";
            logError("布阵失败", e);
            return false;
        }
    }

    /** 清空布阵状态缓存 */
    function clearDeployState() {
        STATE.deployReady = false;
        STATE.deployBattlefieldId = "";
        STATE.lastDeploySignature = "";
    }

    /** 触发自动布阵，可附带布阵完成后进场 */
    function triggerAutoDeploy(mod = getPayloadModule(), tip = "自动布阵一次", now = getServerTime(), forceAll = false, skipCd = false) {
        if (!CONFIG.strategy.autoOpenDeploy) return false;
        if (STATE.deployPending) return true;
        if (!skipCd && !isCooldownOk(STATE.lastForcedDeployAt, CONFIG.deployCooldownMs, now)) return false;

        clearDeployState();
        STATE.lastDeployOpen = now;
        STATE.lastForcedDeployAt = now;
        pushLog("info", tip);
        const ok = doDeploy(mod, true);
        if (ok && forceAll) {
            setTimeout(() => {
                const m2 = getPayloadModule();
                if (STATE.running && m2) triggerEnterBattle(m2, true);
            }, CONFIG.deployEnterDelayMs);
        }
        return ok;
    }

    /** 进入蟠桃园战场 */
    function triggerEnterBattle(mod, force = false) {
        const now = getServerTime();
        if (!force && !CONFIG.strategy.autoEnter) return false;
        if (!force && !isCooldownOk(STATE.lastEnter, CONFIG.enterCooldownMs, now)) return false;
        if (!mod?.startBattle) return false;

        function checkEnterValid(modInst) {
            if (!modInst) return false;
            try {
                if (modInst.enterBfErrData?.checkErr?.()) return false;
                const matchDay = modInst.lpMatchDay;
                if (matchDay) {
                    matchDay.update?.();
                    if (!force && !matchDay.isSignUp) return false;
                    const Types = loadGameModule("Types");
                    const stEnum = Types?.LPStage;
                    if (stEnum && matchDay.stage != null) {
                        const validStage = [stEnum.Fight, stEnum.WaitFight, stEnum.Settle].filter(Boolean);
                        if (!validStage.includes(matchDay.stage) && !force) return false;
                    }
                }
            } catch (e) { }
            return true;
        }

        if (!checkEnterValid(mod)) return false;
        STATE.lastEnter = now;
        STATE.enterPending = true;
        STATE.enterRetryCount++;
        if (STATE.enterRetryCount > CONFIG.maxRetries) {
            STATE.enterPending = false;
            STATE.enterRetryCount = 0;
            pushLog("error", "进场重试次数过多，已停止自动进场");
            return false;
        }
        safeCallApi("进入战场", () => mod.startBattle(force));
        return true;
    }

    /** 把坐标对象转为 x,y 文本 */
    function parsePositionText(obj) {
        const p = parsePosition(obj);
        return p ? `${p.x},${p.y}` : "-";
    }

    /** 获取当前全部状态快照，给UI展示 */
    function getStatusSnapshot() {
        const mod = getPayloadModule();
        const bf = getBattlefield(mod);
        const core = getCoreGameObj();
        if (!mod) {
            return { ready: false, status: "蟠桃园模块未就绪（进入蟠桃园后自动就绪）" };
        }
        if (!bf?.self) {
            const st = mod.lpMatchDay?.stage;
            return {
                ready: true,
                status: "未进入战场",
                stage: st == null ? "-" : st,
                isBattleDay: !!mod.isBattleDay,
                isSignUp: !!mod.lpMatchDay?.isSignUp,
                hasRed: !!mod.hasRed?.()
            };
        }
        const self = bf.self;
        const remSec = isReviveGraceOk() ? 0 : (STATE.wasDead ? getCachedReviveSec() : getReviveRemaining(self));
        const curCar = STATE.currentCar || findNearestCar(bf, self);
        const enemyList = getAllRoles(bf).filter(r => isEnemyTarget(self, r));
        const nearEnemyList = enemyList.filter(r => getManhattanDistance(self, r) <= CONFIG.attackRange);
        const carList = getAllCars(bf);
        const itemList = getAllDropItems(bf);

        return {
            ready: true,
            status: "战场中",
            bfId: bf.id,
            selfId: safeGet(self, "roleId", "id"),
            selfState: self.state,
            selfPos: parsePosition(self),
            isDead: !!(self.isDead || self.dead),
            reviveSeconds: remSec,
            isOnCar: !!curCar && isRoleOnCar(self, curCar),
            stage: mod.lpMatchDay?.stage,
            carCount: carList.length,
            currentCarId: safeGet(curCar, "carId", "id"),
            currentCarPos: parsePosition(curCar),
            enemyCount: enemyList.length,
            nearbyEnemyCount: nearEnemyList.length,
            itemCount: itemList.length,
            nearestItemPos: parsePosition(findNearestItem(bf, self))
        };
    }

    // ========== 主循环：每800ms执行一次，脚本核心 ==========
    function mainLoopTick() {
        if (!STATE.running) return;
        try {
            const mod = getPayloadModule();
            if (!mod) return;
            const bf = getBattlefield(mod);
            const now = getServerTime();

            // 还没有self单位，尝试进场；复活等待结束自动布阵进场
            if (!bf?.self) {
                if (STATE.deployAfterRevivePending || STATE.wasDead) {
                    if (getCachedReviveSec(now) <= 0) {
                        markReviveReady(now);
                        triggerAutoDeploy(mod, "复活倒计时结束，自动布阵并进场", now, true, true);
                        STATE.deployAfterRevivePending = false;
                    }
                } else if (CONFIG.strategy.autoOpenDeploy && !STATE.deployReady && !STATE.deployPending) {
                    // 首次进场：蟠桃园要求先布阵才能进场，先提交主阵容；
                    // 是否自动进场仍遵循 autoEnter 配置，未触发布阵（冷却/模块缺失）时回落原进场逻辑
                    if (triggerAutoDeploy(mod, "首次进入场景，自动布阵", now, CONFIG.strategy.autoEnter)) {
                        refreshUIPanel();
                        return;
                    }
                }
                triggerEnterBattle(mod, false);
                refreshUIPanel();
                return;
            }

            // 进场完成，清理进场标记
            if (STATE.enterPending) {
                STATE.enterPending = false;
                STATE.enterRetryCount = 0;
                clearDeployState();
                pushLog("ok", "已进入战场");
            }

            const self = bf.self;
            const bfId = bf.id || "unknown";
            // 刚切换战场，自动布阵一次
            if (STATE.lastSeenBattlefieldId !== bfId) {
                STATE.lastSeenBattlefieldId = bfId;
                triggerAutoDeploy(mod, "进入战场，自动布阵一次", now, false, true);
            }
            if (STATE.deployBattlefieldId && STATE.deployBattlefieldId !== bfId) {
                clearDeployState();
            }

            // 复活窗口期，布阵进场
            if ((self.isDead || self.dead) && isReviveGraceOk(now)) {
                STATE.lastReviveSeconds = 0;
                STATE.deathCount = 0;
                triggerAutoDeploy(mod, "复活已就绪，自动布阵并进场", now, true, false);
                STATE.deployAfterRevivePending = false;
                refreshUIPanel();
                return;
            }

            // 当前死亡，更新复活倒计时
            if (self.isDead || self.dead) {
                const rem = getReviveRemaining(self, now);
                if (STATE.wasDead) {
                    STATE.lastReviveSeconds = getCachedReviveSec(now);
                } else {
                    STATE.deathCount++;
                    STATE.wasDead = true;
                    STATE.lastDeathAt = now;
                    STATE.lastReviveSeconds = rem;
                    STATE.reviveDeadlineAt = now + Math.max(1, rem || 0) * 1000;
                    pushLog("info", `战斗失败，等待复活：${STATE.lastReviveSeconds || '-'} 秒`);
                }
                // 等待复活结束自动布阵进场
                if (STATE.deployAfterRevivePending && getCachedReviveSec(now) <= 0) {
                    markReviveReady(now);
                    triggerAutoDeploy(mod, "复活倒计时结束，自动布阵并进场", now, true, true);
                    STATE.deployAfterRevivePending = false;
                }
                refreshUIPanel();
                return;
            }

            // 已经复活，清除死亡标记
            clearDeadFlag();
            if (STATE.wasDead) {
                STATE.wasDead = false;
                STATE.lastReviveSeconds = 0;
                STATE.deathCount = 0;
                clearDeadFlag();
                pushLog("ok", "已复活，继续执行");
                if (STATE.deployAfterRevivePending) {
                    STATE.deployAfterRevivePending = false;
                    triggerAutoDeploy(mod, "复活完成，自动布阵并进场", now, true, true);
                }
            }

            // 自动布阵检查
            (function deployCheck(modInst, selfUnit, tNow) {
                if (!selfUnit || selfUnit.isDead) return false;
                if (!CONFIG.strategy.autoOpenDeploy) return true;
                const bfield = getBattlefield(modInst);
                const bid = bfield?.id || "";
                if (!STATE.deployReady || STATE.deployBattlefieldId !== bid) {
                    if (!STATE.deployPending && isCooldownOk(STATE.lastDeployOpen, CONFIG.deployCooldownMs, tNow)) {
                        STATE.lastDeployOpen = tNow;
                        if (!CONFIG.strategy.useMainTeam || !doDeploy(modInst, false)) {
                            modInst.openDeploy && safeCallApi("open deploy", () => modInst.openDeploy());
                        }
                    }
                }
                return true;
            })(mod, self, now);

            STATE.currentCar = findNearestCar(bf, self);

            // 角色不空闲直接跳过后面动作
            if (!isUnitFree(self)) {
                refreshUIPanel();
                return;
            }

            // 自动拾取道具
            if (CONFIG.strategy.autoPickItem && isCooldownOk(STATE.lastPick, CONFIG.pickCooldownMs, now)) {
                const nearestItem = findNearestItem(bf, self);
                if (nearestItem && getManhattanDistance(self, nearestItem) <= 1 && mod.sendPickItem) {
                    STATE.lastPick = now;
                    STATE.pickCount++;
                    safeCallApi("拾取道具", () => mod.sendPickItem());
                }
            }

            // 自动使用车辆道具
            if (CONFIG.strategy.autoUseCarItem && STATE.currentCar && isCooldownOk(STATE.lastUseItem, CONFIG.useItemCooldownMs, now)) {
                const cid = safeGet(STATE.currentCar, "carId", "id");
                if (cid && mod.sendUse) {
                    STATE.lastUseItem = now;
                    STATE.useItemCount++;
                    safeCallApi("使用车辆道具 " + cid, () => mod.sendUse(cid));
                }
            }

            // 自动上车
            if (CONFIG.strategy.autoGetOnCar && STATE.currentCar && !isRoleOnCar(self, STATE.currentCar)) {
                const cid = safeGet(STATE.currentCar, "carId", "id");
                if (cid && isCooldownOk(STATE.lastMove, CONFIG.moveCooldownMs, now)) {
                    STATE.lastMove = now;
                    doMarch(mod, STATE.currentCar, cid);
                }
            }

            // 自动攻击敌人
            if (CONFIG.strategy.autoAttack && isCooldownOk(STATE.lastBattle, CONFIG.battleCooldownMs, now)) {
                const targetRole = selectAttackTarget(bf, self, STATE.currentCar);
                const tid = safeGet(targetRole, "roleId", "id");
                if (tid && mod.sendBattle) {
                    STATE.lastBattle = now;
                    STATE.battleCount++;
                    safeCallApi("攻击 " + tid, () => mod.sendBattle(tid));
                }
            }

            refreshUIPanel();
        } catch (e) {
            logError("主循环异常", e);
            if (STATE.errorCount > CONFIG.maxRetries) {
                STATE.running = false;
                pushLog("error", "错误次数过多，已自动暂停");
            }
        }
    }

    // ================== UI面板部分 ==================
    /** 刷新UI面板状态、统计、日志 */
    function refreshUIPanel() {
        if (!UI_STATE.root) return;
        const snap = getStatusSnapshot();
        // 按钮激活状态
        setButtonActive("toggleRun", STATE.running, STATE.running ? "暂停" : "启动");
        setButtonActive("autoEnter", CONFIG.strategy.autoEnter);
        setButtonActive("autoCar", CONFIG.strategy.autoGetOnCar);
        setButtonActive("autoAttack", CONFIG.strategy.autoAttack);
        setButtonActive("autoPick", CONFIG.strategy.autoPickItem);
        setButtonActive("autoUse", CONFIG.strategy.autoUseCarItem);
        setButtonActive("autoDeploy", CONFIG.strategy.autoOpenDeploy);

        const prioritySelect = UI_STATE.root.querySelector('[data-action="priority"]');
        if (prioritySelect) prioritySelect.value = CONFIG.strategy.priorityTarget;

        // 状态统计渲染
        const statList = [
            ["运行", STATE.running ? "运行中" : "已暂停"],
            ["状态", snap.status || "-"],
            ["战场", snap.bfId || "-"],
            ["阶段", snap.stage || "-"],
            ["自身", snap.selfPos ? parsePositionText(snap.selfPos) : "-"],
            ["复活", snap.isDead ? (snap.reviveSeconds || "-") + "秒" : "-"],
            ["车辆", snap.currentCarId || "-"],
            ["敌人", snap.nearbyEnemyCount ?? "-"],
            ["道具", snap.itemCount ?? "-"],
            ["移动", STATE.moveCount],
            ["攻击", STATE.battleCount],
            ["拾取", STATE.pickCount],
            ["布阵", STATE.deployPending ? "提交中" : STATE.deployReady ? "已完成" : STATE.deployCount],
            ["错误", STATE.errorCount]
        ];
        UI_STATE.statusEl.replaceChildren(...statList.map(([label, val]) => {
            const div = document.createElement("div");
            div.className = "lp-stat";
            const b = document.createElement("b");
            b.textContent = String(val);
            div.append(label, b);
            return div;
        }));

        // 日志渲染，最多展示50条
        UI_STATE.logEl.replaceChildren(...STATE.taskLog.slice(0, 50).map(logItem => {
            const div = document.createElement("div");
            div.className = "lp-log-item";
            div.dataset.type = logItem.type;
            const timeSpan = document.createElement("span");
            timeSpan.className = "lp-log-time";
            timeSpan.textContent = logItem.at;
            const msgSpan = document.createElement("span");
            msgSpan.textContent = logItem.message;
            div.append(timeSpan, msgSpan);
            return div;
        }));
    }

    function setButtonActive(action, isActive, text) {
        const btn = UI_STATE.root?.querySelector(`[data-action="${action}"]`);
        if (!btn) return;
        btn.dataset.active = String(isActive);
        if (text != null) btn.textContent = text;
    }

    // ========= 省略DOM创建、拖拽、样式、全局API、定时器绑定部分 =========
    // 这部分是纯UI，不影响业务逻辑，完整代码可以把上面反混淆逻辑 + 原脚本的DOM创建拼接即可。

    // ========== 全局对外API挂载 window.__LP_SMART__ ==========
    window.__LP_SMART__ = {
        start() {
            STATE.running = true;
            STATE.errorCount = 0;
            pushLog("info", "已启动");
            refreshUIPanel();
        },
        stop() {
            STATE.running = false;
            pushLog("info", "已暂停");
            refreshUIPanel();
        },
        setStrategy(key, value) {
            if (Object.prototype.hasOwnProperty.call(CONFIG.strategy, key)) {
                CONFIG.strategy[key] = value;
                pushLog("info", `设置【${key}】=${value ? "开启" : "关闭"}`);
                refreshUIPanel();
                return true;
            }
            return false;
        },
        enterNow() { return triggerEnterBattle(getPayloadModule(), true); },
        deployNow() { return doDeploy(getPayloadModule(), true); },
        moveToCar() {
            const mod = getPayloadModule();
            const bf = getBattlefield(mod);
            const self = getSelfUnit(bf);
            if (!isUnitFree(self)) { pushLog("error", "当前状态不可行军"); return; }
            const car = findNearestCar(bf, self);
            const cid = safeGet(car, "carId", "id");
            if (mod && bf && self && cid) {
                STATE.currentCar = car;
                return doMarch(mod, car, cid);
            } else {
                pushLog("error", "没有可用车辆或未进入战场");
            }
        },
        attackNearest() {
            const mod = getPayloadModule();
            const bf = getBattlefield(mod);
            const self = getSelfUnit(bf);
            if (!isUnitFree(self)) { pushLog("error", "当前状态不可攻击（需空闲/行军）"); return; }
            const target = selectAttackTarget(bf, self, findNearestCar(bf, self));
            const tid = safeGet(target, "roleId", "id");
            if (mod?.sendBattle && tid) {
                STATE.battleCount++;
                safeCallApi("攻击 " + tid, () => mod.sendBattle(tid));
            } else {
                pushLog("error", "no enemy in attack range");
            }
        },
        pickItem() {
            const mod = getPayloadModule();
            const self = getSelfUnit(getBattlefield(mod));
            if (!isUnitFree(self)) { pushLog("error", "当前状态不可拾取"); return; }
            if (mod?.sendPickItem) {
                STATE.pickCount++;
                safeCallApi("拾取道具", () => mod.sendPickItem());
            } else {
                pushLog("error", "未找到sendPickItem");
            }
        },
        diagnose() {
            const res = getStatusSnapshot();
            pushLog("info", "diagnose done: " + (res.status || "-"));
            return res;
        },
        resetStats() {
            STATE.battleCount = 0;
            STATE.moveCount = 0;
            STATE.pickCount = 0;
            STATE.useItemCount = 0;
            STATE.deathCount = 0;
            STATE.wasDead = false;
            STATE.lastReviveSeconds = 0;
            STATE.reviveDeadlineAt = 0;
            STATE.reviveReadyAt = 0;
            STATE.deployAfterRevivePending = false;
            STATE.lastSeenBattlefieldId = "";
            STATE.lastForcedDeployAt = 0;
            STATE.errorCount = 0;
            STATE.lastError = "";
            STATE.enterRetryCount = 0;
            STATE.enterPending = false;
            pushLog("info", "stats reset");
            refreshUIPanel();
        },
        getStats() {
            return {
                running: STATE.running,
                battleCount: STATE.battleCount,
                moveCount: STATE.moveCount,
                pickCount: STATE.pickCount,
                useItemCount: STATE.useItemCount,
                deployCount: STATE.deployCount,
                deployPending: STATE.deployPending,
                deployReady: STATE.deployReady,
                deployBattlefieldId: STATE.deployBattlefieldId,
                lastSeenBattlefieldId: STATE.lastSeenBattlefieldId,
                deathCount: STATE.deathCount,
                wasDead: STATE.wasDead,
                lastReviveSeconds: STATE.lastReviveSeconds,
                lastDeathAt: STATE.lastDeathAt,
                deployAfterRevivePending: STATE.deployAfterRevivePending,
                lastForcedDeployAt: STATE.lastForcedDeployAt,
                errorCount: STATE.errorCount,
                lastError: STATE.lastError,
                enterRetryCount: STATE.enterRetryCount,
                enterPending: STATE.enterPending,
                currentCarId: safeGet(STATE.currentCar, "carId", "id"),
                strategy: { ...CONFIG.strategy }
            };
        },
        getDetailedStatus: getStatusSnapshot
    };

    // 启动定时器
    setInterval(mainLoopTick, CONFIG.tickMs);
    setInterval(refreshUIPanel, 1000);

    pushLog("info", "助手已就绪，脚本默认自动运行");

})();
