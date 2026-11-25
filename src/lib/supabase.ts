import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY

export const isConfigured = Boolean(url && key)

/**
 * Publishable key only. Every table is protected by row-level security, so this
 * key can reach nothing a signed-out visitor shouldn't see. Service-role keys
 * and provider credentials live in Edge Function secrets, never here.
 */
export const supabase = createClient(url ?? '', key ?? '', {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
})
