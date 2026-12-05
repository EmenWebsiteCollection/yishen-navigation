// src/services/supabase.js
import { createClient } from '@supabase/supabase-js';
import { createMockSupabaseClient } from './mockSupabase.js';

export const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || '';
export const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || '';
export const isMockSupabase = !supabaseUrl || !supabaseAnonKey;

// 未配置 Supabase 环境变量时降级为本地内存示例数据客户端，避免预览直接白屏崩溃
if (isMockSupabase) {
  console.warn(
    '未检测到 VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY，当前已切换为本地示例数据模式。'
  );
}

// 创建并导出 Supabase 客户端实例
export const supabase = isMockSupabase
  ? createMockSupabaseClient()
  : createClient(supabaseUrl, supabaseAnonKey);

// 默认导出，方便部分场景下直接引入
export default supabase;
