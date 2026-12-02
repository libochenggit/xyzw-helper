import { createClient } from "@supabase/supabase-js";

const supabase = createClient(
  "https://fuoisydxbftdhzrxavty.supabase.co",
  "sb_secret_YVHq7DWYkpDFhL3bVlT42w_Lyf_UxLH",
  { auth: { persistSession: false } },
);

const { data, error } = await supabase.from("tokens").select("*").limit(1);
if (error) {
  console.log("Error:", error.message);
} else {
  console.log("=== Supabase tokens 表字段 ===");
  const cols = Object.keys(data[0] || {});
  console.log(cols.join("\n"));
  console.log("\n=== 第一条数据各字段 ===");
  for (const col of cols) {
    const v = data[0][col];
    if (typeof v === "string" && v.length > 150) {
      console.log(`  ${col}: ${v.substring(0, 150)}...`);
    } else {
      console.log(`  ${col}:`, v);
    }
  }
}
