// Public browser configuration only. Keep OAuth client secrets out of this file.
export const SUPABASE_URL = "https://peqcqzedujsekzposzqz.supabase.co";
export const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_YJUGW4T0_OfUrKFNhBGZjg_dL7sj_iS";

export const isSupabaseConfigured = Boolean(
  SUPABASE_URL && SUPABASE_PUBLISHABLE_KEY,
);
