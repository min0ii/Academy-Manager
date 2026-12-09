import { createBrowserClient, createChunks, stringToBase64URL } from '@supabase/ssr'

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!

// ── 로그인 정보 보관 방식 (2026-12-09) ──
// linkademy.space 와 그 아래 주소(forest.linkademy.space 기출 해설)가 로그인을 함께 쓰도록
// 로그인 정보를 '.linkademy.space' 전체가 읽는 쿠키에 둔다.
// → Linkademy에 로그인되어 있으면 기출 해설 사이트도 자동 로그인, 로그아웃도 함께 된다.
// 다른 주소(localhost, *.vercel.app)에서는 그 주소에만 저장된다.
// 기출 해설 사이트(forest-math-bank/src/lib/client.ts)도 같은 규칙을 쓴다. 바꿀 때는 둘 다 바꿀 것.
const STORAGE_KEY = `sb-${new URL(supabaseUrl).hostname.split('.')[0]}-auth-token`
const inBrowser = typeof window !== 'undefined'
const sharedDomain = inBrowser && /(^|\.)linkademy\.space$/.test(window.location.hostname)
const cookieOptions = sharedDomain ? { domain: '.linkademy.space', secure: true } : undefined

// 예전 방식(브라우저 localStorage)에 남은 로그인을 쿠키로 한 번 옮긴다 — 아무도 로그아웃되지 않게.
// 클라이언트를 만들기 전에 끝나야 해서 동기로 처리한다.
function moveOldLogin() {
  try {
    const old = window.localStorage.getItem(STORAGE_KEY)
    if (!old) return
    const hasCookie = document.cookie.split(/;\s*/).some(c => c.startsWith(`${STORAGE_KEY}=`) || c.startsWith(`${STORAGE_KEY}.0=`))
    if (!hasCookie) {
      const attrs = [
        'Path=/', `Max-Age=${400 * 24 * 60 * 60}`, 'SameSite=Lax',
        ...(sharedDomain ? ['Domain=.linkademy.space', 'Secure'] : []),
      ].join('; ')
      for (const { name, value } of createChunks(STORAGE_KEY, `base64-${stringToBase64URL(old)}`)) {
        document.cookie = `${name}=${value}; ${attrs}`
      }
    }
    window.localStorage.removeItem(STORAGE_KEY)
  } catch {
    // 옮기지 못해도 다시 로그인하면 되므로 넘어간다
  }
}
if (inBrowser) moveOldLogin()

export const supabase = createBrowserClient(supabaseUrl, supabaseAnonKey, { cookieOptions })

// 기출 해설 사이트 주소
export const FOREST_URL = 'https://forest.linkademy.space'
