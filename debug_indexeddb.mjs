// 在浏览器 Console 执行这个脚本，看看 IndexedDB 里有没有 BIN 数据
// 用 eval 或直接粘贴到 DevTools Console

async function debug() {
  // 1. 看 tokenStore 里 importMethod 是什么
  const storeModule = await import('./src/stores/tokenStore.ts');
  // 不对，浏览器里要直接访问全局的
  // 让我换个方式 — 直接用 IndexedDB API
  
  // 2. 枚举 IndexedDB 所有库
  console.log("=== IndexedDB 数据库列表 ===");
  const databases = await indexedDB.databases();
  console.log(databases);
  
  // 3. 打开可能的库
  for (const dbInfo of databases) {
    if (!dbInfo.name) continue;
    console.log(`\n=== 打开 ${dbInfo.name} ===`);
    try {
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open(dbInfo.name);
        req.onupgradeneeded = () => {};
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      console.log("store 列表:", Array.from(db.objectStoreNames));
      
      // 遍历每个 store，看内容
      for (const storeName of Array.from(db.objectStoreNames)) {
        const tx = db.transaction(storeName, "readonly");
        const store = tx.objectStore(storeName);
        const all = await new Promise((resolve) => {
          const r = store.getAll();
          r.onsuccess = () => resolve(r.result);
          r.onerror = () => resolve([]);
        });
        console.log(`  ${storeName}: ${all.length} 条`);
        if (all.length > 0) {
          const first = all[0];
          console.log(`    第一条 keys:`, Object.keys(first));
          console.log(`    key path:`, store.keyPath);
          const size = first instanceof ArrayBuffer ? first.byteLength : (first?.byteLength || 0);
          console.log(`    类型: ${typeof first} ${first instanceof ArrayBuffer ? 'ArrayBuffer' : ''} ${size ? 'size='+size+'bytes' : ''}`);
        }
      }
      db.close();
    } catch (e) {
      console.log("  打开失败:", e.message);
    }
  }
  
  // 4. 同时看 tokenStore 里每个 token 的 importMethod
  console.log("\n=== tokenStore.gameTokens importMethod ===");
  // 在 Vue 组件里应该能通过 tokenStore 访问，这里需要 DOM 环境
  // 跳过
}

debug();
