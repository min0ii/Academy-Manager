'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase, FOREST_URL } from '@/lib/supabase'
import {
  Home, Calendar, BarChart2, LogOut,
  GraduationCap, User, ChevronLeft, ChevronRight,
  KeyRound, Eye, EyeOff, X, Check, FileText, ClipboardList, Settings, ShieldQuestion, Clock, Heart, Skull, ChevronDown, ChevronUp,
  HelpCircle, Send, BookOpenCheck,
} from 'lucide-react'
import ExamTab from './ExamTab'
import { PageLoading, ListSkeleton, RowsSkeleton } from '@/components/Skeleton'
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend,
} from 'recharts'
import { gradeLabel } from '@/lib/utils'

type Tab = 'home' | 'attendance' | 'grades' | 'homework-clinic' | 'exam' | 'settings'
type HwClinicSub = 'homework' | 'clinic'

type StudentInfo = {
  id: string; name: string; school_name: string | null; grade: string | null; phone: string | null
}
type ClassInfo = {
  id: string; name: string; teacher_name: string | null
  schedules: { day_of_week: number; start_time: string; end_time: string }[]
}
type AttendanceRecord = {
  date: string
  status: 'present' | 'absent' | 'late' | 'early_leave' | 'cancelled'
  note?: string | null; late_minutes?: number; early_leave_minutes?: number
}
type TestRecord = {
  name: string; date: string; maxScore: number | null
  myScore: number | null; myPct: number | null
  avgScore: number | null; avgPct: number | null; classHigh: number | null; classLow: number | null; absent: boolean
  isForfeited?: boolean; noDeadline?: boolean; isAdjusted?: boolean; category?: string | null
  rank?: number | null; totalSubmitted?: number | null
  examId?: string; examType?: string; examFormat?: string; answerReveal?: string
  note?: string | null
}

type StudentContext = {
  student: StudentInfo
  classInfo: ClassInfo | null
  academyName: string
  academyLogo: string | null
}

type ExamResultQuestion = {
  id: string; order_num: number; question_label: string | null; question_text: string | null
  question_type: 'multiple_choice' | 'short_answer' | 'group'; score: number
  parent_question_id?: string | null; group_context?: string | null
}
type ExamResultChoice = { question_id: string; choice_num: number; choice_text: string | null }
type ExamResultAnswer = { question_id: string; student_answer: string | null; is_correct: boolean | null; score_earned: number | null }
type ExamResultCorrect = { question_id: string; answer_text: string; order_num: number }
type ExamResultQStat   = { question_id: string; total: number; correct: number }
type ExamResult = {
  examType: string; title: string; maxScore: number | null; myScore: number | null
  isAbsent: boolean; answerReveal: string; canReveal: boolean
  questions: ExamResultQuestion[]
  choices: ExamResultChoice[]
  myAnswers: ExamResultAnswer[]
  correctAnswers: ExamResultCorrect[]
  questionStats?: ExamResultQStat[]
}
type ExamInquiryReply = { id: string; body: string; created_at: string; teacher_id: string; teacherName: string }
type ExamInquiry = {
  id: string; body: string; created_at: string; question_id: string | null
  exam_questions: { order_num: number; question_label: string | null; question_text: string | null } | null
  exam_inquiry_replies: ExamInquiryReply[]
}
type ClinicRecord = {
  id: string; clinic_name: string | null; date: string
  note: string | null; status: 'done' | 'not_done' | null
}
type HomeworkRecord = {
  id: string; title: string; assigned_date: string
  due_date: string | null; description: string | null
  status: 'done' | 'partial' | 'none' | null; note?: string | null
}

const DAY_NAMES = ['일', '월', '화', '수', '목', '금', '토']

// 소문제 포함 논리 순서대로 답안 가능한 문제 목록 빌드 (order_num 충돌 방지)
function buildSortedAnswerableQs(qs: ExamResultQuestion[]): ExamResultQuestion[] {
  const topLevel = qs.filter(q => !q.parent_question_id).sort((a, b) => a.order_num - b.order_num)
  const cbp = new Map<string, ExamResultQuestion[]>()
  for (const q of qs) {
    if (q.parent_question_id) {
      if (!cbp.has(q.parent_question_id)) cbp.set(q.parent_question_id, [])
      cbp.get(q.parent_question_id)!.push(q)
    }
  }
  for (const [k, v] of cbp) cbp.set(k, [...v].sort((a, b) => a.order_num - b.order_num))
  const result: ExamResultQuestion[] = []
  for (const q of topLevel) {
    if (q.question_type === 'group') {
      result.push(...(cbp.get(q.id) ?? []))
    } else {
      result.push(q)
    }
  }
  return result
}

const ATTEND_STYLE: Record<string, { label: string; color: string; dot: string }> = {
  present:     { label: '출석', color: 'text-emerald-600', dot: 'bg-emerald-500' },
  late:        { label: '지각', color: 'text-amber-600',   dot: 'bg-amber-400' },
  early_leave: { label: '조퇴', color: 'text-blue-600',    dot: 'bg-blue-400' },
  absent:      { label: '결석', color: 'text-red-600',     dot: 'bg-red-500' },
  cancelled:   { label: '휴강', color: 'text-slate-400',   dot: 'bg-slate-300' },
}
const CLINIC_STYLE: Record<string, { label: string; color: string; bg: string }> = {
  done:     { label: '완료',   color: 'text-emerald-700', bg: 'bg-emerald-50' },
  not_done: { label: '미완료', color: 'text-red-700',     bg: 'bg-red-50' },
}
const HW_STYLE: Record<string, { label: string; color: string; bg: string }> = {
  partial: { label: '오답(완벽) 완료', color: 'text-teal-700', bg: 'bg-teal-50 ring-1 ring-teal-300' },
  done:    { label: '완료',    color: 'text-emerald-700', bg: 'bg-emerald-50' },
  none:    { label: '미완료',  color: 'text-red-700',     bg: 'bg-red-50' },
}

// 문항별 반 정답률 — 제출한 학생 중 몇 명이 맞혔는지.
// 답을 안 쓴 문항은 오답으로 잡힌다 (선생님 화면의 문항 분석과 같은 기준).
function QuestionRate({ stat }: { stat?: ExamResultQStat }) {
  if (!stat || stat.total === 0) return null
  const rate = Math.round((stat.correct / stat.total) * 100)
  const color = rate >= 70 ? 'text-emerald-600' : rate >= 40 ? 'text-amber-600' : 'text-red-500'
  return (
    <p className="text-xs text-slate-500 mt-1.5">
      반 정답률 <span className={`font-bold ${color}`}>{rate}%</span>
      <span className="text-slate-400"> · {stat.total}명 중 {stat.correct}명</span>
    </p>
  )
}

export default function StudentPage() {
  const router = useRouter()
  const [tab, setTab]         = useState<Tab>('home')
  const [loading, setLoading] = useState(true)
  const [student, setStudent]     = useState<StudentInfo | null>(null)
  const [classInfo, setClassInfo] = useState<ClassInfo | null>(null)
  const [academyName, setAcademyName] = useState('')
  const [academyLogo, setAcademyLogo] = useState<string | null>(null)
  const [allContexts, setAllContexts] = useState<StudentContext[]>([])
  const [selectedCtxIdx, setSelectedCtxIdx] = useState(0)

  // 비밀번호 변경
  // pwStep: 'pw' → 비밀번호 입력, 'sq' → 보안질문 설정(mustChangePw일 때만), 'done' → 완료
  const [mustChangePw, setMustChangePw] = useState(false)
  const [showPwModal, setShowPwModal]   = useState(false)
  const [pwStep, setPwStep]             = useState<'pw' | 'sq' | 'done'>('pw')
  const [newPw, setNewPw]               = useState('')
  const [confirmPw, setConfirmPw]       = useState('')
  const [showNewPw, setShowNewPw]       = useState(false)
  const [showConfirmPw, setShowConfirmPw] = useState(false)
  const [pwError, setPwError]   = useState('')
  const [pwSaving, setPwSaving] = useState(false)

  // 노트 펼치기
  const [expandedNotes, setExpandedNotes] = useState<Set<string>>(new Set())
  function toggleNote(key: string) {
    setExpandedNotes(prev => { const n = new Set(prev); n.has(key) ? n.delete(key) : n.add(key); return n })
  }

  // 출석
  const [attendance, setAttendance] = useState<AttendanceRecord[]>([])
  const [calMonth, setCalMonth]     = useState(() => new Date())
  const [attendLoaded, setAttendLoaded] = useState(false)
  const [attendLoading, setAttendLoading] = useState(false)

  // 성적
  const [tests, setTests]             = useState<TestRecord[]>([])
  const [gradesLoaded, setGradesLoaded]   = useState(false)
  const [gradesLoading, setGradesLoading] = useState(false)
  const [gradeCategoryFilter, setGradeCategoryFilter] = useState<string | null>(null)
  const [chartCategory, setChartCategory]             = useState<string | null>(null)

  // 시험 결과 상세 모달
  const [examResultModal, setExamResultModal] = useState<ExamResult | null>(null)
  const [examResultRankInfo, setExamResultRankInfo] = useState<{ rank: number; total: number } | null>(null)
  const [loadingExamResult, setLoadingExamResult] = useState(false)

  // 시험 질문 (Q&A)
  const [examInquiries, setExamInquiries]         = useState<ExamInquiry[]>([])
  const [currentExamId, setCurrentExamId]         = useState<string | null>(null)
  const [openInquiryFor, setOpenInquiryFor]       = useState<string | null>(null) // question_id 또는 'general'
  const [inquiryText, setInquiryText]             = useState('')
  const [submittingInquiry, setSubmittingInquiry] = useState(false)

  // 설정 — 계정 탈퇴
  const [showDeleteModal, setShowDeleteModal]     = useState(false)
  const [deleteConfirmText, setDeleteConfirmText] = useState('')
  const [deleting, setDeleting]                   = useState(false)
  const [deleteError, setDeleteError]             = useState('')

  // 설정 — 보안 질문
  const [currentSQ, setCurrentSQ]         = useState<string | null>(null)
  const [sqLoaded, setSqLoaded]           = useState(false)
  const [showSqModal, setShowSqModal]     = useState(false)
  const [sqQuestion, setSqQuestion]       = useState('')
  const [sqAnswer, setSqAnswer]           = useState('')
  const [sqSaving, setSqSaving]           = useState(false)
  const [sqSaved, setSqSaved]             = useState(false)
  const [sqError, setSqError]             = useState('')

  // 목숨
  const [livesEnabled, setLivesEnabled] = useState(false)
  const [myLives, setMyLives]           = useState(0)
  const [livesDefault, setLivesDefault] = useState(3)
  const [myAcademyId, setMyAcademyId]   = useState('')
  const [myStudentId, setMyStudentId]   = useState('')
  const [showLivesLog, setShowLivesLog]   = useState(false)
  const [livesLog, setLivesLog]           = useState<{ id: string; delta: number; reason: string; source: string; created_at: string; triggered_at: string }[]>([])
  const [livesLogLoading, setLivesLogLoading] = useState(false)

  // 빌보드
  type BillboardEntry = { rank: number; name: string; lives: number }
  const [billboard, setBillboard]               = useState<BillboardEntry[]>([])
  const [billboardEnabled, setBillboardEnabled] = useState(false)
  const [billboardShowLast, setBillboardShowLast] = useState(false)
  const [billboardMinLives, setBillboardMinLives] = useState<number | null>(null)
  const [billboardLoaded, setBillboardLoaded]   = useState(false)

  // 과제·클리닉
  const [hwClinicSub, setHwClinicSub]   = useState<HwClinicSub>('homework')
  const [homeworks, setHomeworks]       = useState<HomeworkRecord[]>([])
  const [hwLoaded, setHwLoaded]         = useState(false)
  const [expandedHwId, setExpandedHwId] = useState<string | null>(null)
  const [hwLoading, setHwLoading]       = useState(false)
  const [clinics, setClinics]           = useState<ClinicRecord[]>([])
  const [clinicLoaded, setClinicLoaded] = useState(false)
  const [clinicLoading, setClinicLoading] = useState(false)

  // 더보기
  const [showAllAttend, setShowAllAttend]   = useState(false)
  const [showAllGrades, setShowAllGrades]   = useState(false)
  const [showAllHomework, setShowAllHomework] = useState(false)
  const [showAllClinics, setShowAllClinics] = useState(false)

  useEffect(() => { loadBase() }, [])

  useEffect(() => {
    if (!student || !classInfo) return
    if (tab === 'attendance' && !attendLoaded) loadAttendance()
    if (tab === 'grades'     && !gradesLoaded) loadGrades()
    if (tab === 'homework-clinic') {
      if (hwClinicSub === 'homework' && !hwLoaded)     loadHomework()
      if (hwClinicSub === 'clinic'   && !clinicLoaded) loadClinics()
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, hwClinicSub, student, classInfo])

  async function getToken() {
    const { data: { session } } = await supabase.auth.getSession()
    return session?.access_token ?? null
  }

  async function loadBase() {
    setLoading(true)
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) { router.replace('/login'); return }

    const { data: profile } = await supabase
      .from('profiles').select('role, must_change_password, security_question').eq('id', user.id).single()

    if (!profile || profile.role !== 'student') {
      if (profile?.role === 'teacher') router.replace('/dashboard')
      else if (profile?.role === 'parent') router.replace('/parent')
      else router.replace('/login')
      return
    }

    if (profile.must_change_password) { setMustChangePw(true); setShowPwModal(true) }
    setCurrentSQ(profile.security_question ?? null)
    setSqLoaded(true)

    const token = await getToken()
    if (!token) { setLoading(false); return }

    const res = await fetch('/api/student', { headers: { Authorization: `Bearer ${token}` } })
    const json = await res.json()

    const contexts: StudentContext[] = json.contexts ?? []
    setAllContexts(contexts)
    setSelectedCtxIdx(0)

    if (contexts.length > 0) {
      const ctx = contexts[0]
      setStudent(ctx.student)
      setClassInfo(ctx.classInfo)
      setAcademyName(ctx.academyName)
      setAcademyLogo(ctx.academyLogo)
      // 목숨·빌보드를 병렬로 받고, 둘 다 끝난 뒤 화면을 한 번에 표시 (홈 카드가 따로따로 뜨지 않도록)
      await Promise.all([
        loadLives(ctx.student.id, token),
        ctx.classInfo?.id ? loadBillboard(ctx.classInfo.id, token) : Promise.resolve(),
      ])
      // 탭 데이터 백그라운드 프리페치 — 탭 진입 시 로딩이 안 보이도록
      prefetchTabs(ctx)
    }

    setLoading(false)
  }

  // 선택된 컨텍스트의 모든 탭 데이터를 미리(병렬) 받아둠
  function prefetchTabs(ctx: StudentContext) {
    if (!ctx.classInfo) return
    loadAttendance(ctx)
    loadGrades(ctx)
    loadHomework(ctx)
    loadClinics(ctx)
  }

  async function loadLives(studentId: string, token: string) {
    const res = await fetch(`/api/lives?action=my-lives&studentId=${studentId}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    if (!res.ok) return
    const json = await res.json()
    setMyStudentId(studentId)
    if (json.enabled) {
      setLivesEnabled(true)
      setMyLives(json.lives)
      setLivesDefault(json.livesDefault)
      if (json.academyId) setMyAcademyId(json.academyId)
    }
  }

  async function loadBillboard(classId: string, token: string) {
    const res = await fetch(`/api/lives/billboard?classId=${classId}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    if (!res.ok) return
    const json = await res.json()
    setBillboardEnabled(json.billboardEnabled ?? false)
    if (json.billboardEnabled) {
      setBillboard(json.billboard ?? [])
      setBillboardShowLast(json.showLast ?? false)
      setBillboardMinLives(json.minLives ?? null)
    }
    setBillboardLoaded(true)
  }

  async function loadLivesLog() {
    if (!myStudentId || !myAcademyId) return
    setLivesLogLoading(true)
    const token = await getToken()
    if (!token) { setLivesLogLoading(false); return }
    const res = await fetch(`/api/lives?action=lives-log&studentId=${myStudentId}&academyId=${myAcademyId}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    if (res.ok) {
      const json = await res.json()
      setLivesLog(json.logs ?? [])
    }
    setLivesLogLoading(false)
  }

  async function switchContext(idx: number) {
    if (idx === selectedCtxIdx) return
    const ctx = allContexts[idx]
    setSelectedCtxIdx(idx)
    setStudent(ctx.student)
    setClassInfo(ctx.classInfo)
    setAcademyName(ctx.academyName)
    setAcademyLogo(ctx.academyLogo)
    // 탭 데이터 초기화
    setAttendLoaded(false); setAttendance([])
    setGradesLoaded(false); setTests([])
    setHwLoaded(false); setHomeworks([])
    setClinicLoaded(false); setClinics([])
    setExpandedHwId(null)
    setExpandedNotes(new Set())
    setGradeCategoryFilter(null)
    setShowAllAttend(false); setShowAllGrades(false)
    setShowAllHomework(false); setShowAllClinics(false)
    setLivesEnabled(false); setMyLives(0)
    setBillboardLoaded(false); setBillboard([])
    setTab('home')
    const token = await getToken()
    if (token) {
      loadLives(ctx.student.id, token)
      if (ctx.classInfo?.id) loadBillboard(ctx.classInfo.id, token)
    }
    // 전환한 컨텍스트의 탭 데이터도 미리 받아둠
    prefetchTabs(ctx)
  }

  async function loadAttendance(ovr?: StudentContext) {
    const s = ovr?.student ?? student
    const ci = ovr?.classInfo ?? classInfo
    if (!s || !ci) return
    setAttendLoaded(true); setAttendLoading(true)
    const token = await getToken(); if (!token) { setAttendLoading(false); return }
    const res = await fetch(
      `/api/grades?action=my-attendance&classId=${ci.id}&studentId=${s.id}`,
      { headers: { Authorization: `Bearer ${token}` } }
    )
    const json = await res.json()
    setAttendance((json.records ?? []).map((r: any) => ({
      date: r.date, status: r.status as AttendanceRecord['status'],
      note: r.note ?? null, late_minutes: r.late_minutes ?? undefined, early_leave_minutes: r.early_leave_minutes ?? undefined,
    })))
    setAttendLoading(false)
  }

  async function loadGrades(ovr?: StudentContext) {
    const s = ovr?.student ?? student
    const ci = ovr?.classInfo ?? classInfo
    if (!s || !ci) return
    setGradesLoaded(true); setGradesLoading(true)
    const token = await getToken(); if (!token) { setGradesLoading(false); return }
    const res = await fetch(`/api/grades?action=my-grades&classId=${ci.id}&studentId=${s.id}`,
      { headers: { Authorization: `Bearer ${token}` } })
    const json = await res.json()
    setTests(json.records ?? []); setGradesLoading(false)
  }

  async function openExamResult(examId: string, rankInfo?: { rank: number; total: number } | null) {
    if (!student) return
    setLoadingExamResult(true)
    setCurrentExamId(examId)
    const token = await getToken(); if (!token) { setLoadingExamResult(false); return }
    const [res, iRes] = await Promise.all([
      fetch(`/api/exams/${examId}/student-result?studentId=${student.id}`, { headers: { Authorization: `Bearer ${token}` } }),
      fetch(`/api/exam-inquiries?examId=${examId}&studentId=${student.id}`, { headers: { Authorization: `Bearer ${token}` } }),
    ])
    if (res.ok) {
      const data = await res.json()
      setExamResultModal(data)
      setExamResultRankInfo(rankInfo ?? null)
    }
    if (iRes.ok) {
      const iData = await iRes.json()
      setExamInquiries(iData.inquiries ?? [])
    }
    setLoadingExamResult(false)
  }

  async function deleteInquiry(inquiryId: string) {
    const token = await getToken()
    if (!token) return
    const res = await fetch(`/api/exam-inquiries/${inquiryId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    })
    if (res.ok) setExamInquiries(prev => prev.filter(i => i.id !== inquiryId))
  }

  async function submitInquiry(questionId: string | null) {
    if (!currentExamId) return
    setSubmittingInquiry(true)
    const token = await getToken()
    if (!token) { setSubmittingInquiry(false); return }
    const res = await fetch('/api/exam-inquiries', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ examId: currentExamId, questionId, body: inquiryText.trim() || '질문 있어요' }),
    })
    if (res.ok) {
      const { inquiry } = await res.json()
      setExamInquiries(prev => [...prev, inquiry])
      setInquiryText('')
      setOpenInquiryFor(null)
    }
    setSubmittingInquiry(false)
  }

  function closeExamResult() {
    setExamResultModal(null)
    setExamResultRankInfo(null)
    setExamInquiries([])
    setCurrentExamId(null)
    setOpenInquiryFor(null)
    setInquiryText('')
  }

  async function loadHomework(ovr?: StudentContext) {
    const s = ovr?.student ?? student
    const ci = ovr?.classInfo ?? classInfo
    if (!s || !ci) return
    setHwLoaded(true); setHwLoading(true)
    const token = await getToken(); if (!token) { setHwLoading(false); return }
    const res = await fetch(`/api/grades?action=my-homework&classId=${ci.id}&studentId=${s.id}`,
      { headers: { Authorization: `Bearer ${token}` } })
    const json = await res.json()
    setHomeworks(json.records ?? []); setHwLoading(false)
  }

  async function loadClinics(ovr?: StudentContext) {
    const s = ovr?.student ?? student
    const ci = ovr?.classInfo ?? classInfo
    if (!s || !ci) return
    setClinicLoaded(true); setClinicLoading(true)
    const token = await getToken(); if (!token) { setClinicLoading(false); return }
    const res = await fetch(`/api/grades?action=my-clinic&classId=${ci.id}&studentId=${s.id}`,
      { headers: { Authorization: `Bearer ${token}` } })
    const json = await res.json()
    setClinics(json.records ?? []); setClinicLoading(false)
  }

  async function handleChangePw(e: React.FormEvent) {
    e.preventDefault(); setPwError('')
    if (newPw.length < 6) { setPwError('비밀번호는 6자 이상이어야 해요.'); return }
    if (newPw !== confirmPw) { setPwError('비밀번호가 일치하지 않아요.'); return }
    setPwSaving(true)
    const { error } = await supabase.auth.updateUser({ password: newPw })
    if (error) { setPwError(error.message); setPwSaving(false); return }
    const { data: { user } } = await supabase.auth.getUser()
    if (user) await supabase.from('profiles').update({ must_change_password: false }).eq('id', user.id)
    setMustChangePw(false)
    setPwSaving(false)
    if (mustChangePw && !currentSQ) {
      // 초기 비번 변경 완료 → 보안 질문 설정 단계로
      setPwStep('sq')
      setSqQuestion(''); setSqAnswer(''); setSqError('')
    } else {
      // 일반 비번 변경 → 완료
      setPwStep('done')
      setTimeout(() => { setShowPwModal(false); setPwStep('pw'); setNewPw(''); setConfirmPw('') }, 1800)
    }
  }

  async function handleSignOut() {
    await supabase.auth.signOut(); router.replace('/login')
  }

  async function handleSaveSQ(e: React.FormEvent, fromPwModal = false) {
    e.preventDefault()
    setSqError('')
    if (!sqQuestion.trim()) { setSqError('질문을 입력해주세요.'); return }
    if (!sqAnswer.trim()) { setSqError('답변을 입력해주세요.'); return }
    setSqSaving(true)
    const token = await getToken()
    if (!token) { setSqSaving(false); return }
    const res = await fetch('/api/security-question', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ question: sqQuestion.trim(), answer: sqAnswer.trim() }),
    })
    const json = await res.json()
    setSqSaving(false)
    if (!res.ok) { setSqError(json.error ?? '오류가 발생했어요.'); return }
    setCurrentSQ(sqQuestion.trim())
    setSqSaved(true)
    if (fromPwModal) {
      // 비밀번호 모달 내 보안질문 → 완료 단계로
      setPwStep('done')
      setTimeout(() => {
        setShowPwModal(false); setPwStep('pw')
        setNewPw(''); setConfirmPw('')
        setSqSaved(false); setSqQuestion(''); setSqAnswer('')
      }, 1800)
    } else {
      setTimeout(() => {
        setShowSqModal(false); setSqSaved(false)
        setSqQuestion(''); setSqAnswer('')
      }, 1500)
    }
  }

  async function handleDeleteAccount() {
    if (deleteConfirmText !== '탈퇴') return
    setDeleting(true); setDeleteError('')
    const token = await getToken()
    if (!token) { setDeleting(false); return }
    const res = await fetch('/api/delete-self', { method: 'POST', headers: { Authorization: `Bearer ${token}` } })
    const json = await res.json()
    if (json.success) {
      await supabase.auth.signOut()
      router.replace('/login')
    } else {
      setDeleteError(json.error ?? '오류가 발생했어요.')
      setDeleting(false)
    }
  }

  function getCalendarDays() {
    const year = calMonth.getFullYear(), month = calMonth.getMonth()
    const firstDay = new Date(year, month, 1).getDay()
    const daysInMonth = new Date(year, month + 1, 0).getDate()
    const days: (number | null)[] = []
    for (let i = 0; i < firstDay; i++) days.push(null)
    for (let d = 1; d <= daysInMonth; d++) days.push(d)
    return days
  }
  function getAttendForDay(day: number) {
    const y = calMonth.getFullYear(), m = String(calMonth.getMonth()+1).padStart(2,'0'), d = String(day).padStart(2,'0')
    return attendance.find(a => a.date === `${y}-${m}-${d}`)
  }

  // 통계
  const heldAttend = attendance.filter(a => a.status !== 'cancelled')
  const attendStats = {
    total: heldAttend.length,
    present: heldAttend.filter(a => a.status==='present').length,
    late: heldAttend.filter(a => a.status==='late').length,
    earlyLeave: heldAttend.filter(a => a.status==='early_leave').length,
    absent: heldAttend.filter(a => a.status==='absent').length,
  }
  const attendRate = attendStats.total > 0
    ? Math.round((attendStats.present + attendStats.late + attendStats.earlyLeave) / attendStats.total * 100) : null

  const gradeCategories = [...new Set(tests.map(t => t.category).filter(Boolean))] as string[]
  const filteredTests = gradeCategoryFilter ? tests.filter(t => t.category === gradeCategoryFilter) : tests
  const scoredTests = filteredTests.filter(t => !t.absent && t.myScore !== null && t.maxScore !== null)
  const pcts = scoredTests.map(t => (t.myScore! / t.maxScore!) * 100)
  const avgPct = pcts.length > 0 ? Math.round(pcts.reduce((a,b) => a+b, 0) / pcts.length) : null
  const maxPct = pcts.length > 0 ? Math.round(Math.max(...pcts)) : null
  const minPct = pcts.length > 0 ? Math.round(Math.min(...pcts)) : null
  const classAvgPcts = scoredTests.filter(t => t.avgScore !== null).map(t => (t.avgScore! / t.maxScore!) * 100)
  const classAvgPct = classAvgPcts.length > 0 ? Math.round(classAvgPcts.reduce((a,b) => a+b, 0) / classAvgPcts.length) : null
  const testNames = filteredTests.map(t => t.name)
  const duplicateTestNames = new Set(testNames.filter((n, i) => testNames.indexOf(n) !== i))

  const hwStats = {
    total:   homeworks.length,
    done:    homeworks.filter(h => h.status === 'done').length,
    partial: homeworks.filter(h => h.status === 'partial').length,
    notDone: homeworks.filter(h => h.status !== 'done' && h.status !== 'partial').length,
  }

  const statusClinics = clinics.filter(c => c.status !== null)
  const clinicDone = statusClinics.filter(c => c.status === 'done').length
  const clinicRate = statusClinics.length > 0 ? Math.round(clinicDone / statusClinics.length * 100) : null

  const TABS: { key: Tab; label: string; Icon: React.ElementType }[] = [
    { key: 'home',           label: '홈',        Icon: Home },
    { key: 'attendance',     label: '출석',      Icon: Calendar },
    { key: 'grades',         label: '성적',      Icon: BarChart2 },
    { key: 'homework-clinic',label: '과제·클리닉', Icon: ClipboardList },
    { key: 'exam',           label: '답안제출',   Icon: FileText },
    { key: 'settings',       label: '설정',      Icon: Settings },
  ]

  // 현재 탭의 데이터 준비 여부 — main의 key에 넣어 "로딩 끝→내용 등장" 순간에도 부드럽게 페이드
  const tabReady =
    tab === 'attendance'      ? (attendLoaded && !attendLoading) :
    tab === 'grades'          ? (gradesLoaded && !gradesLoading) :
    tab === 'homework-clinic' ? (hwClinicSub === 'homework' ? (hwLoaded && !hwLoading) : (clinicLoaded && !clinicLoading)) :
    true

  if (loading) return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50">
      <PageLoading />
    </div>
  )

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <header className="bg-white border-b border-slate-200 px-4 py-3 flex items-center justify-between sticky top-0 z-10">
        <button
          onClick={() => setTab('home')}
          className="flex items-center gap-2 hover:opacity-75 transition-opacity"
        >
          {academyLogo ? (
            <img src={academyLogo} alt="학원 로고" className="w-7 h-7 rounded-lg object-cover" />
          ) : (
            <div className="w-7 h-7 rounded-lg bg-blue-600 flex items-center justify-center">
              <GraduationCap size={15} className="text-white" />
            </div>
          )}
          <span className="text-sm font-bold text-slate-800">{academyName || '학원'}</span>
        </button>
        <button onClick={handleSignOut}
          className="flex items-center gap-1.5 text-slate-400 hover:text-slate-600 text-sm transition-colors">
          <LogOut size={15} /><span className="hidden sm:block">로그아웃</span>
        </button>
      </header>

      {mustChangePw && !showPwModal && (
        <div onClick={() => setShowPwModal(true)}
          className="bg-amber-500 text-white text-xs text-center py-2.5 px-4 font-medium cursor-pointer hover:bg-amber-600 transition-colors">
          🔒 초기 비밀번호를 사용 중이에요. 탭하여 비밀번호를 변경해주세요.
        </div>
      )}

      <main key={`${tab}-${tabReady}`} className="flex-1 max-w-lg mx-auto w-full px-4 py-5 pb-28 space-y-4 animate-fade-in-up">

        {/* ── 홈 ── */}
        {tab === 'home' && (
          <>
            {(() => {
              // 목숨 상태 4단계 분류
              const livesState = !livesEnabled
                ? 'normal'
                : myLives < 0
                ? 'danger'
                : myLives === 0
                ? 'warning'
                : myLives >= livesDefault
                ? 'perfect'
                : 'normal'

              const CARD = {
                perfect: { bg: 'from-emerald-500 to-emerald-700', muted: 'text-emerald-100',    border: 'border-emerald-400/40', label: 'text-emerald-200' },
                normal:  { bg: 'from-blue-600 to-blue-800',       muted: 'text-blue-200',        border: 'border-blue-500/40',    label: 'text-blue-300'    },
                warning: { bg: 'from-amber-500 to-amber-700',     muted: 'text-amber-100',       border: 'border-amber-400/40',   label: 'text-amber-200'   },
                danger:  { bg: 'from-red-700 to-red-950',         muted: 'text-red-300',         border: 'border-red-600/40',     label: 'text-red-300'     },
              }
              const GREETING = {
                perfect: { sub: '오늘도 최고예요! 🌟', main: '정말 잘하고 있어요 ✨' },
                normal:  { sub: '안녕하세요 👋',       main: '오늘도 열심히 해봐요!' },
                warning: { sub: '⚠️ 위험해요!',        main: '목숨을 회복하세요!' },
                danger:  { sub: '💀 정신 차리세요!',   main: '더 열심히 해야 해요...' },
              }
              const c = CARD[livesState]
              const g = GREETING[livesState]

              const isNeg = livesState === 'danger'
              const filledCount   = isNeg ? 0 : Math.min(myLives, Math.min(livesDefault, 10))
              const emptyCount    = Math.min(livesDefault, 10) - filledCount
              const skullCount    = isNeg ? Math.min(Math.abs(myLives), 10) : 0
              const skullOverflow = isNeg && Math.abs(myLives) > 10 ? Math.abs(myLives) - 10 : 0
              const bonusOverflow = !isNeg && myLives > 10 ? myLives - 10 : 0

              const emptyHeartColor =
                livesState === 'danger'  ? 'text-red-900/60 fill-red-900/30' :
                livesState === 'warning' ? 'text-amber-300/50 fill-amber-300/20' :
                livesState === 'perfect' ? 'text-emerald-300/50 fill-emerald-300/20' :
                'text-blue-500/50 fill-blue-500/20'

              return (
                <div className={`bg-gradient-to-br ${c.bg} rounded-2xl p-5 text-white transition-all`}>
                  <p className={`text-sm ${c.muted}`}>{g.sub}</p>
                  <h1 className="text-xl font-bold mt-1">{student ? `${student.name}님` : '학생님'}</h1>
                  <p className={`text-xs mt-2 ${c.muted}`}>{g.main}</p>
                  {livesEnabled && (
                    <div className={`mt-3 pt-3 border-t ${c.border}`}>
                      <p className={`text-xs mb-1.5 ${c.label}`}>내 목숨</p>
                      <div className="flex items-center gap-1 flex-wrap">
                        {Array.from({ length: filledCount }).map((_, i) => (
                          <Heart key={`f${i}`} size={16} className="text-red-400 fill-red-400 drop-shadow-sm" />
                        ))}
                        {Array.from({ length: emptyCount }).map((_, i) => (
                          <Heart key={`e${i}`} size={16} className={emptyHeartColor} />
                        ))}
                        {Array.from({ length: skullCount }).map((_, i) => (
                          <Skull key={`s${i}`} size={16} className="text-gray-950 fill-gray-950 drop-shadow" />
                        ))}
                        {skullOverflow > 0 && <span className="text-xs font-bold text-gray-950 ml-0.5">+{skullOverflow}</span>}
                        {bonusOverflow > 0 && <span className="text-xs font-bold text-red-300 ml-0.5">+{bonusOverflow}</span>}
                        {myLives === 0 && <span className={`text-xs ml-1 ${c.label}`}>목숨이 없어요 😢</span>}
                      </div>
                      <button
                        onClick={() => {
                          if (!showLivesLog) loadLivesLog()
                          setShowLivesLog(v => !v)
                        }}
                        className={`mt-2.5 flex items-center gap-1 text-xs font-semibold ${c.label} opacity-80 hover:opacity-100`}
                      >
                        {showLivesLog ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                        목숨 변동내역 보기
                      </button>

                      {/* 변동내역 — 카드 안에서 부드럽게 확장 */}
                      <div className={`grid transition-all duration-300 ease-in-out ${showLivesLog ? 'grid-rows-[1fr] mt-3' : 'grid-rows-[0fr]'}`}>
                        <div className="overflow-hidden">
                          <div className={`border-t ${c.border} pt-3`}>
                            {livesLogLoading ? (
                              <p className={`text-xs text-center py-2 ${c.muted}`}>불러오는 중...</p>
                            ) : livesLog.length === 0 ? (
                              <p className={`text-xs text-center py-2 ${c.muted}`}>변동 내역이 없어요</p>
                            ) : (
                              <div className="space-y-2 max-h-56 overflow-y-auto">
                                {livesLog.map(log => (
                                  <div key={log.id} className="flex items-center gap-3">
                                    <span className={`text-sm font-bold flex-shrink-0 w-8 text-right ${log.delta > 0 ? 'text-emerald-300' : log.delta < 0 ? 'text-red-300' : 'text-white/50'}`}>
                                      {log.delta > 0 ? `+${log.delta}` : log.delta === 0 ? '기준' : log.delta}
                                    </span>
                                    <div className="flex-1 min-w-0">
                                      <p className="text-xs text-white/90 truncate">{log.reason}</p>
                                      <p className={`text-xs ${c.muted}`}>{new Date(log.triggered_at).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</p>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )
            })()}

            {/* 기출 해설 사이트 배너 (새 탭, 같은 로그인) */}
            <a
              href={FOREST_URL}
              target="_blank"
              rel="noopener"
              className="flex items-center gap-3 bg-gradient-to-br from-emerald-700 to-teal-700 rounded-2xl px-4 py-3.5 text-white active:opacity-90 transition-opacity"
            >
              <div className="p-2 bg-white/15 rounded-xl flex-shrink-0">
                <BookOpenCheck size={20} />
              </div>
              <div className="flex-1 min-w-0">
                <p className="font-bold text-sm">기출 해설 보기</p>
                <p className="text-xs text-emerald-100 mt-0.5">평가원·교육청·사관학교·경찰대 기출, 번호로 해설 찾기</p>
              </div>
              <ChevronRight size={18} className="text-emerald-200 flex-shrink-0" />
            </a>

            {/* 빌보드 */}
            {livesEnabled && billboardEnabled && billboardLoaded && (
              <StudentBillboardCard billboard={billboard} minLives={billboardMinLives} showLast={billboardShowLast} />
            )}

            {/* 학원 선택기 (여러 학원에 다닐 때만 표시) */}
            {allContexts.length > 1 && (
              <div className="flex gap-2 overflow-x-auto pb-1 -mx-4 px-4">
                {allContexts.map((ctx, i) => (
                  <button key={i}
                    onClick={() => switchContext(i)}
                    className={`flex-shrink-0 px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors ${
                      i === selectedCtxIdx
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'bg-white text-slate-500 border-slate-200 hover:border-blue-300'
                    }`}
                  >
                    {ctx.academyName || '학원'}
                  </button>
                ))}
              </div>
            )}

            {/* 오늘 수업 카드 */}
            {classInfo && (() => {
              const todayDow = new Date().getDay()
              const todaySchedules = classInfo.schedules.filter(s => s.day_of_week === todayDow)
              if (todaySchedules.length === 0) return null
              return (
                <div className="bg-blue-50 border border-blue-100 rounded-2xl px-4 py-3.5 flex items-center gap-3">
                  <div className="w-9 h-9 rounded-xl bg-blue-600 flex items-center justify-center flex-shrink-0">
                    <Clock size={16} className="text-white" />
                  </div>
                  <div>
                    <p className="text-xs text-blue-500 font-semibold mb-0.5">오늘 수업</p>
                    {todaySchedules.map((s, i) => (
                      <p key={i} className="text-sm font-bold text-blue-800">
                        {classInfo.name} · {s.start_time.slice(0,5)}~{s.end_time.slice(0,5)}
                      </p>
                    ))}
                  </div>
                </div>
              )
            })()}

            {student ? (
              <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
                <h2 className="font-bold text-slate-800 text-sm">내 정보</h2>
                <div className="flex items-center gap-3">
                  <div className="w-12 h-12 rounded-full bg-blue-100 flex items-center justify-center flex-shrink-0">
                    <User size={22} className="text-blue-600" />
                  </div>
                  <div>
                    <p className="font-bold text-slate-800">{student.name}</p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {[student.school_name, gradeLabel(student.grade)].filter(Boolean).join(' · ')}
                    </p>
                  </div>
                </div>
                {classInfo ? (
                  <div className="bg-slate-50 rounded-xl p-4 space-y-2.5">
                    <InfoRow label="소속 반" value={classInfo.name} />
                    {classInfo.teacher_name && <InfoRow label="담당 선생님" value={classInfo.teacher_name} />}
                    {classInfo.schedules.length > 0 && (
                      <div className="flex items-start gap-2.5">
                        <span className="text-xs text-slate-500 w-20 flex-shrink-0 pt-0.5">정기 수업</span>
                        <div className="space-y-0.5">
                          {classInfo.schedules.map((s, i) => (
                            <p key={i} className="text-sm text-slate-700">
                              매주 {DAY_NAMES[s.day_of_week]}요일 {s.start_time.slice(0,5)}~{s.end_time.slice(0,5)}
                            </p>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="bg-slate-50 rounded-xl px-4 py-3 text-xs text-slate-400 text-center">아직 배정된 반이 없어요</div>
                )}
              </div>
            ) : (
              <div className="bg-white rounded-2xl border border-slate-200 p-6 text-center">
                <p className="text-slate-400 text-sm">학생 정보를 불러올 수 없어요.</p>
                <p className="text-slate-300 text-xs mt-1">선생님께 문의해 주세요.</p>
              </div>
            )}

          </>
        )}

        {/* ── 출석 ── */}
        {tab === 'attendance' && (
          <>
            {!classInfo ? <NoClass /> : (!attendLoaded || attendLoading) ? <ListSkeleton cards={2} rows={6} /> : (
              <>
                <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
                  <h2 className="font-bold text-slate-800 text-sm">출석 현황</h2>
                  {attendRate !== null && (
                    <div className="flex items-end gap-2">
                      <span className="text-4xl font-black text-emerald-600">{attendRate}%</span>
                      <span className="text-slate-400 text-sm pb-1">출석률</span>
                    </div>
                  )}
                  <div className="grid grid-cols-4 gap-2">
                    {[
                      { label: '출석', value: attendStats.present,    color: 'text-emerald-600' },
                      { label: '지각', value: attendStats.late,       color: 'text-amber-600' },
                      { label: '조퇴', value: attendStats.earlyLeave, color: 'text-blue-600' },
                      { label: '결석', value: attendStats.absent,     color: 'text-red-600' },
                    ].map(({ label, value, color }) => (
                      <div key={label} className="bg-slate-50 rounded-xl p-3 text-center">
                        <p className={`text-xl font-bold ${color}`}>{value}</p>
                        <p className="text-xs text-slate-500 mt-0.5">{label}</p>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <button onClick={() => setCalMonth(m => { const n = new Date(m); n.setMonth(n.getMonth()-1); return n })}
                      className="p-2 rounded-lg hover:bg-slate-100"><ChevronLeft size={16} className="text-slate-500" /></button>
                    <h3 className="font-bold text-slate-800 text-sm">{calMonth.getFullYear()}년 {calMonth.getMonth()+1}월</h3>
                    <button onClick={() => setCalMonth(m => { const n = new Date(m); n.setMonth(n.getMonth()+1); return n })}
                      className="p-2 rounded-lg hover:bg-slate-100"><ChevronRight size={16} className="text-slate-500" /></button>
                  </div>
                  <div className="grid grid-cols-7 text-center text-xs font-semibold">
                    {['일','월','화','수','목','금','토'].map((d,i) => (
                      <div key={d} className={`py-1 ${i===0?'text-red-400':i===6?'text-blue-400':'text-slate-400'}`}>{d}</div>
                    ))}
                  </div>
                  <div className="grid grid-cols-7 gap-0.5">
                    {getCalendarDays().map((day, i) => {
                      if (day === null) return <div key={i} />
                      const record = getAttendForDay(day)
                      const today = new Date()
                      const isToday = today.getFullYear()===calMonth.getFullYear() && today.getMonth()===calMonth.getMonth() && today.getDate()===day
                      const dow = i % 7
                      return (
                        <div key={i} className="flex flex-col items-center py-1.5 gap-1">
                          <span className={`text-xs font-medium leading-none ${isToday?'bg-blue-600 text-white rounded-full w-6 h-6 flex items-center justify-center':dow===0?'text-red-400':dow===6?'text-blue-400':'text-slate-700'}`}>{day}</span>
                          <span className={`w-1.5 h-1.5 rounded-full ${record ? (ATTEND_STYLE[record.status]?.dot ?? 'bg-slate-300') : 'invisible'}`} />
                        </div>
                      )
                    })}
                  </div>
                  <div className="flex flex-wrap gap-3 pt-1 border-t border-slate-100">
                    {Object.entries(ATTEND_STYLE).map(([key, val]) => (
                      <div key={key} className="flex items-center gap-1.5">
                        <span className={`w-2 h-2 rounded-full ${val.dot}`} /><span className="text-xs text-slate-500">{val.label}</span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
                  <div className="px-5 py-4 border-b border-slate-100"><h2 className="font-bold text-slate-800 text-sm">출결 기록</h2></div>
                  {heldAttend.length === 0 ? (
                    <div className="px-5 py-8 text-center text-slate-400 text-sm">출결 기록이 없어요</div>
                  ) : (
                    <>
                      <div className="divide-y divide-slate-50">
                        {(showAllAttend ? heldAttend : heldAttend.slice(0, 5)).map((a, i) => {
                          const style = ATTEND_STYLE[a.status]
                          return (
                            <div key={i} className="flex items-center gap-3 px-5 py-3">
                              <span className={`w-2 h-2 rounded-full flex-shrink-0 ${style.dot}`} />
                              <div className="flex-1 min-w-0">
                                <span className="text-sm text-slate-700">{a.date.replace(/-/g,'. ')}</span>
                                {a.note && (() => {
                                  const key = `att-${a.date}`
                                  const isLong = a.note.length > 40
                                  const expanded = expandedNotes.has(key)
                                  return (
                                    <div>
                                      <p className={`text-xs text-slate-400 mt-0.5 break-words ${!expanded && isLong ? 'line-clamp-2' : ''}`}>{a.note}</p>
                                      {isLong && (
                                        <button onClick={() => toggleNote(key)} className="text-xs text-slate-400 underline underline-offset-2 mt-0.5">
                                          {expanded ? '접기' : '자세히 보기'}
                                        </button>
                                      )}
                                    </div>
                                  )
                                })()}
                              </div>
                              <span className={`text-xs font-semibold flex-shrink-0 ${style.color}`}>
                                {style.label}
                                {a.status==='late' && a.late_minutes ? ` ${a.late_minutes}분` : ''}
                                {a.status==='early_leave' && a.early_leave_minutes ? ` ${a.early_leave_minutes}분` : ''}
                              </span>
                            </div>
                          )
                        })}
                      </div>
                      {heldAttend.length > 5 && (
                        <button onClick={() => setShowAllAttend(v => !v)}
                          className="w-full py-3 text-xs font-semibold text-slate-500 hover:text-slate-700 hover:bg-slate-50 transition-colors border-t border-slate-100">
                          {showAllAttend ? '접기' : `더보기 (${heldAttend.length - 5}개 더)`}
                        </button>
                      )}
                    </>
                  )}
                </div>
              </>
            )}
          </>
        )}

        {/* ── 성적 ── */}
        {tab === 'grades' && (
          <>
            {!classInfo ? <NoClass /> : (
              <>
                {gradeCategories.length > 0 && (
                  <div className="flex gap-2 flex-wrap">
                    <button onClick={() => setGradeCategoryFilter(null)}
                      className={`text-xs px-3 py-1.5 rounded-full font-medium transition-colors ${!gradeCategoryFilter ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}>
                      전체
                    </button>
                    {gradeCategories.map(cat => (
                      <button key={cat} onClick={() => setGradeCategoryFilter(cat)}
                        className={`text-xs px-3 py-1.5 rounded-full font-medium transition-colors ${gradeCategoryFilter === cat ? 'bg-violet-600 text-white' : 'bg-violet-50 text-violet-700 hover:bg-violet-100'}`}>
                        {cat}
                      </button>
                    ))}
                  </div>
                )}
                {scoredTests.length > 0 && (
                  <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
                    <h2 className="font-bold text-slate-800 text-sm">성적 요약</h2>
                    <div className="grid grid-cols-2 gap-3">
                      {[
                        { label: '내 평균 득점률', value: avgPct !== null ? `${avgPct}%` : '-', color: 'text-blue-700' },
                        { label: '반 평균 득점률', value: classAvgPct !== null ? `${classAvgPct}%` : '-', color: 'text-violet-700' },
                      ].map(({ label, value, color }) => (
                        <div key={label} className="bg-slate-50 rounded-xl p-3 text-center">
                          <p className={`text-2xl font-black ${color}`}>{value}</p>
                          <p className="text-xs text-slate-500 mt-0.5">{label}</p>
                        </div>
                      ))}
                    </div>
                    <p className="text-xs text-slate-400 leading-relaxed">
                      득점률은 각 시험의 만점을 100%로 환산한 점수예요.<br />
                      예) 80점 만점에 64점 → 80%
                    </p>
                  </div>
                )}
                {(() => {
                  function dayKo(dateStr: string): string {
                    const days = ['일', '월', '화', '수', '목', '금', '토']
                    const [y, m, d] = dateStr.split('-').map(Number)
                    return days[new Date(y, m - 1, d).getDay()]
                  }
                  const sortedTests = tests.slice().sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''))
                  const allCats = [...new Set(sortedTests.map(t => t.category).filter(Boolean))] as string[]
                  const selCat = chartCategory
                  const isAll = selCat === null
                  let chartPoints: { name: string; 내점수: number | null; 반평균: number | null }[] = []
                  if (isAll) {
                    chartPoints = sortedTests
                      .filter(t => !t.absent && t.myScore !== null && t.maxScore !== null)
                      .map(t => ({
                        name: `${t.date.slice(5).replace('-', '/')}(${dayKo(t.date)}) ${t.name.slice(0, 5)}`,
                        내점수: t.maxScore! > 0 ? Math.round((t.myScore! / t.maxScore!) * 100) : null,
                        반평균: t.avgScore !== null && t.maxScore! > 0 ? Math.round((t.avgScore / t.maxScore!) * 100) : null,
                      }))
                  } else {
                    const byDate: Record<string, { my: number; max: number; avg: number; avgMax: number }> = {}
                    for (const t of sortedTests) {
                      if (t.category !== selCat) continue
                      if (!t.date) continue
                      if (!byDate[t.date]) byDate[t.date] = { my: 0, max: 0, avg: 0, avgMax: 0 }
                      if (t.myScore !== null && !t.absent) byDate[t.date].my += t.myScore
                      if (t.maxScore !== null) byDate[t.date].max += t.maxScore
                      if (t.avgScore !== null && t.maxScore !== null) {
                        byDate[t.date].avg += t.avgScore
                        byDate[t.date].avgMax += t.maxScore
                      }
                    }
                    chartPoints = Object.entries(byDate).map(([date, { my, max, avg, avgMax }]) => ({
                      name: `${date.slice(5).replace('-', '/')}(${dayKo(date)})`,
                      내점수: max > 0 ? Math.round((my / max) * 100) : null,
                      반평균: avgMax > 0 ? Math.round((avg / avgMax) * 100) : null,
                    }))
                  }
                  return (
                    <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
                      <div className="p-5 border-b border-slate-100">
                        <h2 className="font-bold text-slate-800 text-sm">성적 추이</h2>
                        <div className="flex gap-1.5 flex-wrap mt-2">
                          <button onClick={() => setChartCategory(null)}
                            className={`px-2.5 py-1 rounded-full text-xs font-medium transition-colors ${selCat === null ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-500 hover:bg-slate-200'}`}>
                            전체
                          </button>
                          {allCats.map(cat => (
                            <button key={cat} onClick={() => setChartCategory(cat)}
                              className={`px-2.5 py-1 rounded-full text-xs font-medium transition-colors ${selCat === cat ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-500 hover:bg-slate-200'}`}>
                              {cat}
                            </button>
                          ))}
                        </div>
                      </div>
                      {tests.length === 0 ? (
                        <p className="text-center py-8 text-slate-400 text-sm">시험 기록이 없어요</p>
                      ) : chartPoints.length === 0 ? (
                        <p className="text-center py-8 text-slate-400 text-sm">해당 카테고리 기록이 없어요</p>
                      ) : (
                        <div className="p-4">
                          <div className="overflow-x-auto">
                            <div style={{ width: Math.max(320, chartPoints.length * (isAll ? 90 : 80)) }}>
                              <LineChart width={Math.max(320, chartPoints.length * (isAll ? 90 : 80))} height={200} data={chartPoints}
                                margin={{ top: 5, right: 8, left: -20, bottom: isAll ? 24 : 5 }}>
                                <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                                <XAxis dataKey="name" tick={{ fontSize: isAll ? 9 : 11, fill: '#94a3b8' }}
                                  angle={isAll ? -35 : 0} textAnchor={isAll ? 'end' : 'middle'} height={isAll ? 54 : 30} />
                                <YAxis domain={[0, 100]} tick={{ fontSize: 10, fill: '#94a3b8' }} tickFormatter={v => `${v}%`} />
                                <Tooltip formatter={(value, name) => [`${value}%`, name]} contentStyle={{ fontSize: 12, borderRadius: 8, border: '1px solid #e2e8f0' }} />
                                <Legend iconType="circle" wrapperStyle={{ fontSize: 11 }} />
                                <Line type="monotone" dataKey="내점수" stroke="#3b82f6" strokeWidth={2} dot={{ r: 4 }} connectNulls />
                                <Line type="monotone" dataKey="반평균" stroke="#94a3b8" strokeWidth={2} dot={{ r: 3 }} strokeDasharray="4 2" connectNulls />
                              </LineChart>
                            </div>
                          </div>
                          {chartPoints.length > 6 && (
                            <p className="text-xs text-slate-400 text-center mt-2">← 스크롤해서 전체 보기</p>
                          )}
                        </div>
                      )}
                    </div>
                  )
                })()}
                <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
                  <div className="px-5 py-4 border-b border-slate-100"><h2 className="font-bold text-slate-800 text-sm">전체 성적 기록</h2></div>
                  {gradesLoading ? (
                    <RowsSkeleton rows={4} />
                  ) : tests.length === 0 ? (
                    <div className="px-5 py-8 text-center text-slate-400 text-sm">성적 기록이 없어요</div>
                  ) : (
                    <>
                    <div className="divide-y divide-slate-100">
                      {(showAllGrades ? [...filteredTests].reverse() : [...filteredTests].reverse().slice(0, 5)).map((t, i) => {
                        const isClickable = t.examType === 'auto' && t.examId
                        return (
                          <div key={i}
                            className={`px-5 py-4 ${isClickable ? 'cursor-pointer hover:bg-slate-50 transition-colors active:bg-slate-100' : ''}`}
                            onClick={() => { if (isClickable && t.examId) openExamResult(t.examId, (t.rank != null && t.totalSubmitted != null) ? { rank: t.rank, total: t.totalSubmitted } : null) }}>
                            <div className="flex items-start justify-between gap-3 mb-2">
                              <div className="flex-1 min-w-0">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <p className="text-sm font-semibold text-slate-800 truncate" title={t.name}>
                                    {duplicateTestNames.has(t.name) ? `${t.name} (${t.date.slice(5).replace('-', '/')})` : t.name}
                                  </p>
                                  {t.noDeadline && <span className="text-xs bg-emerald-50 text-emerald-600 px-1.5 py-0.5 rounded-full flex-shrink-0">자유응시</span>}
                                  {isClickable && <ChevronRight size={14} className="text-slate-300 flex-shrink-0" />}
                                </div>
                                <p className="text-xs text-slate-400 mt-0.5">{t.date.replace(/-/g,'. ')}{t.maxScore !== null ? ` · 만점 ${t.maxScore}점` : ''}</p>
                              </div>
                              {t.isForfeited ? (
                                <span className="text-xs text-orange-500 bg-orange-50 px-2 py-1 rounded-lg flex-shrink-0 font-semibold">시험 포기</span>
                              ) : t.absent ? (
                                <span className="text-xs text-slate-400 bg-slate-100 px-2 py-1 rounded-lg flex-shrink-0">결시</span>
                              ) : t.examFormat === 'pass_fail' ? (
                                t.myScore === 1 ? (
                                  <span className="text-sm font-black text-emerald-600 flex-shrink-0">통과 ✅</span>
                                ) : t.myScore === 0 ? (
                                  <span className="text-sm font-black text-red-500 flex-shrink-0">불통 ❌</span>
                                ) : (
                                  <span className="text-xs text-slate-400 flex-shrink-0">미기록</span>
                                )
                              ) : t.myScore !== null ? (
                                <div className="text-right flex-shrink-0">
                                  <p className={`text-base font-black ${t.myPct===null?'text-slate-700':t.myPct>=80?'text-emerald-600':t.myPct>=60?'text-blue-600':'text-red-600'}`}>{t.myScore}점</p>
                                  {t.myPct !== null && <p className="text-xs text-slate-400">{t.myPct}%</p>}
                                  {t.isAdjusted && <p className="text-xs text-amber-500 mt-0.5">점수 수정됨</p>}
                                </div>
                              ) : <span className="text-xs text-slate-400 flex-shrink-0">미입력</span>}
                            </div>
                            {t.examFormat !== 'pass_fail' && (t.avgScore !== null || t.classHigh !== null || (t.rank != null && t.myScore !== null)) && (
                              <div className="flex gap-3 text-xs text-slate-500 bg-slate-50 rounded-xl px-3 py-2 flex-wrap">
                                {t.avgScore !== null && <>
                                  <span>반평균 <strong className="text-slate-700">{t.avgScore}점</strong></span>
                                  <span className="text-slate-300">|</span>
                                </>}
                                {t.classHigh !== null && <>
                                  <span>최고 <strong className="text-emerald-600">{t.classHigh}점</strong></span>
                                  <span className="text-slate-300">|</span>
                                  <span>최저 <strong className="text-red-500">{t.classLow !== null ? `${t.classLow}점` : '-'}</strong></span>
                                </>}
                                {t.rank != null && t.myScore !== null && <>
                                  <span className="text-slate-300">|</span>
                                  <span><span className="text-slate-400">{t.totalSubmitted}명 중</span> <strong className="text-blue-600">{t.rank}위</strong></span>
                                </>}
                              </div>
                            )}
                            {t.note && (
                              <p className="text-xs text-slate-500 mt-1.5 bg-slate-50 rounded-xl px-3 py-2 break-words">💬 {t.note}</p>
                            )}
                          </div>
                        )
                      })}
                    </div>
                    {filteredTests.length > 5 && (
                      <button onClick={() => setShowAllGrades(v => !v)}
                        className="w-full py-3 text-xs font-semibold text-slate-500 hover:text-slate-700 hover:bg-slate-50 transition-colors border-t border-slate-100">
                        {showAllGrades ? '접기' : `더보기 (${filteredTests.length - 5}개 더)`}
                      </button>
                    )}
                    </>
                  )}
                </div>
              </>
            )}
          </>
        )}

        {/* ── 과제·클리닉 ── */}
        {tab === 'homework-clinic' && (
          <>
            {!classInfo ? <NoClass /> : (
              <>
                {/* 서브 토글 */}
                <div className="flex bg-white rounded-2xl border border-slate-200 p-1.5 gap-1.5">
                  {([{ key: 'homework', label: '과제' }, { key: 'clinic', label: '클리닉' }] as const).map(({ key, label }) => (
                    <button key={key} onClick={() => setHwClinicSub(key)}
                      className={`flex-1 py-2.5 rounded-xl text-sm font-semibold transition-colors ${
                        hwClinicSub === key ? 'bg-blue-600 text-white shadow-sm' : 'text-slate-500 hover:text-slate-700'
                      }`}>
                      {label}
                    </button>
                  ))}
                </div>

                {/* 과제 */}
                {hwClinicSub === 'homework' && (
                  <>
                    {hwStats.total > 0 && (
                      <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
                        <h2 className="font-bold text-slate-800 text-sm">과제 현황</h2>
                        <div className="grid grid-cols-3 gap-2">
                          {[
                            { label: '오답(완벽) 완료', value: hwStats.partial, color: 'text-teal-600' },
                            { label: '완료',    value: hwStats.done,    color: 'text-emerald-600' },
                            { label: '미완료',  value: hwStats.notDone, color: 'text-red-600' },
                          ].map(({ label, value, color }) => (
                            <div key={label} className="bg-slate-50 rounded-xl p-3 text-center">
                              <p className={`text-xl font-bold ${color}`}>{value}</p>
                              <p className="text-xs text-slate-500 mt-0.5">{label}</p>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                    <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
                      <div className="px-5 py-4 border-b border-slate-100"><h2 className="font-bold text-slate-800 text-sm">과제 목록</h2></div>
                      {hwLoading ? (
                        <RowsSkeleton rows={4} />
                      ) : homeworks.length === 0 ? (
                        <div className="px-5 py-8 text-center text-slate-400 text-sm">과제 기록이 없어요</div>
                      ) : (
                        <>
                        <div className="divide-y divide-slate-100">
                          {(showAllHomework ? homeworks : homeworks.slice(0, 5)).map(h => {
                            const style = h.status ? HW_STYLE[h.status] : null
                            const isExpanded = expandedHwId === h.id
                            return (
                              <div key={h.id}
                                className={`px-5 py-3.5 ${h.description ? 'cursor-pointer hover:bg-slate-50' : ''} transition-colors`}
                                onClick={() => h.description && setExpandedHwId(isExpanded ? null : h.id)}
                              >
                                <div className="flex items-center gap-3">
                                  <div className="flex-1 min-w-0">
                                    <p className="text-sm font-semibold text-slate-800">{h.title}</p>
                                    <p className="text-xs text-slate-400 mt-0.5">
                                      {h.assigned_date.replace(/-/g,'. ')}
                                      {h.due_date && ` · 마감 ${h.due_date.replace(/-/g,'.')}`}
                                    </p>
                                    {h.note && (() => {
                                      const key = `hw-${h.id}`
                                      const isLong = h.note!.length > 40
                                      const expanded = expandedNotes.has(key)
                                      return (
                                        <div>
                                          <p className={`text-xs text-slate-500 mt-0.5 break-words ${!expanded && isLong ? 'line-clamp-2' : ''}`}>💬 {h.note}</p>
                                          {isLong && (
                                            <button onClick={e => { e.stopPropagation(); toggleNote(key) }} className="text-xs text-slate-400 underline underline-offset-2 mt-0.5">
                                              {expanded ? '접기' : '자세히 보기'}
                                            </button>
                                          )}
                                        </div>
                                      )
                                    })()}
                                  </div>
                                  {style ? (
                                    <span className={`text-xs font-semibold px-2.5 py-1 rounded-lg flex-shrink-0 ${style.bg} ${style.color}`}>{style.label}</span>
                                  ) : (
                                    <span className="text-xs text-slate-400 bg-slate-100 px-2.5 py-1 rounded-lg flex-shrink-0">미기록</span>
                                  )}
                                </div>
                                {h.description && (
                                  <>
                                    {!isExpanded && (
                                      <p className="mt-1 text-xs text-slate-400 truncate">{h.description}</p>
                                    )}
                                    <div className={`grid transition-all duration-200 ease-in-out ${isExpanded ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'}`}>
                                      <div className="overflow-hidden">
                                        <p className="mt-2 text-xs text-slate-600 leading-relaxed bg-slate-50 rounded-lg px-3 py-2 whitespace-pre-wrap">{h.description}</p>
                                      </div>
                                    </div>
                                  </>
                                )}
                              </div>
                            )
                          })}
                        </div>
                        {homeworks.length > 5 && (
                          <button onClick={() => setShowAllHomework(v => !v)}
                            className="w-full py-3 text-xs font-semibold text-slate-500 hover:text-slate-700 hover:bg-slate-50 transition-colors border-t border-slate-100">
                            {showAllHomework ? '접기' : `더보기 (${homeworks.length - 5}개 더)`}
                          </button>
                        )}
                        </>
                      )}
                    </div>
                  </>
                )}

                {/* 클리닉 */}
                {hwClinicSub === 'clinic' && (
                  <>
                    {clinicLoading ? (
                      <ListSkeleton cards={2} rows={3} />
                    ) : (
                      <>
                        {clinics.some(c => c.status !== null) && (
                          <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
                            <h2 className="font-bold text-slate-800 text-sm">클리닉 현황</h2>
                            <div className="flex items-end gap-2">
                              <span className="text-4xl font-black text-amber-600">{clinicRate ?? 0}%</span>
                              <span className="text-slate-400 text-sm pb-1">완료율</span>
                            </div>
                            <div className="grid grid-cols-2 gap-2">
                              {[
                                { label: '완료',   value: clinics.filter(c => c.status==='done').length,     color: 'text-emerald-600' },
                                { label: '미완료', value: clinics.filter(c => c.status==='not_done').length, color: 'text-red-600' },
                              ].map(({ label, value, color }) => (
                                <div key={label} className="bg-slate-50 rounded-xl p-3 text-center">
                                  <p className={`text-xl font-bold ${color}`}>{value}</p>
                                  <p className="text-xs text-slate-500 mt-0.5">{label}</p>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
                          <div className="px-5 py-4 border-b border-slate-100"><h2 className="font-bold text-slate-800 text-sm">클리닉 기록</h2></div>
                          {clinics.length === 0 ? (
                            <div className="px-5 py-8 text-center text-slate-400 text-sm">클리닉 기록이 없어요</div>
                          ) : (
                            <>
                              <div className="divide-y divide-slate-50">
                                {(showAllClinics ? clinics : clinics.slice(0, 5)).map((c, i) => {
                                  const style = c.status ? CLINIC_STYLE[c.status] : null
                                  return (
                                    <div key={c.id ?? i} className="flex items-start gap-3 px-5 py-3.5">
                                      <div className="flex-1 min-w-0">
                                        <p className="text-sm font-semibold text-slate-800 truncate">{c.clinic_name ?? '클리닉'}</p>
                                        <p className="text-xs text-slate-400 mt-0.5">{c.date.replace(/-/g,'. ')}</p>
                                        {c.note && (() => {
                                          const key = `clinic-${c.id}`
                                          const isLong = c.note!.length > 40
                                          const expanded = expandedNotes.has(key)
                                          return (
                                            <div>
                                              <p className={`text-xs text-slate-400 mt-0.5 break-words ${!expanded && isLong ? 'line-clamp-2' : ''}`}>{c.note}</p>
                                              {isLong && (
                                                <button onClick={() => toggleNote(key)} className="text-xs text-slate-400 underline underline-offset-2 mt-0.5">
                                                  {expanded ? '접기' : '자세히 보기'}
                                                </button>
                                              )}
                                            </div>
                                          )
                                        })()}
                                      </div>
                                      {style ? (
                                        <span className={`text-xs font-semibold px-2.5 py-1 rounded-lg flex-shrink-0 ${style.bg} ${style.color}`}>{style.label}</span>
                                      ) : (
                                        <span className="text-xs text-slate-400 bg-slate-100 px-2.5 py-1 rounded-lg flex-shrink-0">기록 안됨</span>
                                      )}
                                    </div>
                                  )
                                })}
                              </div>
                              {clinics.length > 5 && (
                                <button onClick={() => setShowAllClinics(v => !v)}
                                  className="w-full py-3 text-xs font-semibold text-slate-500 hover:text-slate-700 hover:bg-slate-50 transition-colors border-t border-slate-100">
                                  {showAllClinics ? '접기' : `더보기 (${clinics.length - 5}개 더)`}
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </>
                    )}
                  </>
                )}
              </>
            )}
          </>
        )}

        {/* ── 답안 제출 ── */}
        {tab === 'exam' && (
          <ExamTab
            classId={classInfo?.id ?? null}
            studentId={student?.id ?? null}
            onSubmitted={() => setGradesLoaded(false)}
          />
        )}

        {/* ── 설정 ── */}
        {tab === 'settings' && (
          <div className="space-y-4">
            <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-100">
                <h2 className="font-bold text-slate-800 text-sm">계정</h2>
              </div>
              <button onClick={() => setShowPwModal(true)}
                className="w-full flex items-center justify-between px-5 py-4 hover:bg-slate-50 transition-colors">
                <div className="flex items-center gap-3">
                  <KeyRound size={17} className="text-slate-500" />
                  <span className="text-sm text-slate-700">비밀번호 변경</span>
                </div>
                <ChevronRight size={16} className="text-slate-400" />
              </button>
              <div className="border-t border-slate-100">
                <button onClick={handleSignOut}
                  className="w-full flex items-center gap-3 px-5 py-4 hover:bg-slate-50 transition-colors">
                  <LogOut size={17} className="text-slate-500" />
                  <span className="text-sm text-slate-700">로그아웃</span>
                </button>
              </div>
            </div>

            {/* 비밀번호 찾기 질문 */}
            <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
                <div>
                  <h2 className="font-bold text-slate-800 text-sm">비밀번호 찾기 질문</h2>
                  <p className="text-xs text-slate-400 mt-0.5">비밀번호를 잊었을 때 사용해요</p>
                </div>
                {sqLoaded && (
                  <span className={`text-xs font-semibold px-2.5 py-1 rounded-full ${currentSQ ? 'bg-emerald-50 text-emerald-600' : 'bg-amber-50 text-amber-600'}`}>
                    {currentSQ ? '설정됨' : '미설정'}
                  </span>
                )}
              </div>
              <div className="px-5 py-4 space-y-3">
                {currentSQ && (
                  <div className="bg-slate-50 rounded-xl px-4 py-3">
                    <p className="text-xs text-slate-500 mb-1">현재 질문</p>
                    <p className="text-sm text-slate-700 font-medium">{currentSQ}</p>
                  </div>
                )}
                {!currentSQ && (
                  <p className="text-xs text-slate-500 leading-relaxed">
                    질문과 답변을 설정해두면 비밀번호를 잊었을 때<br />스스로 재설정할 수 있어요.
                  </p>
                )}
                <button
                  onClick={() => { setSqQuestion(currentSQ ?? ''); setSqAnswer(''); setSqError(''); setSqSaved(false); setShowSqModal(true) }}
                  className="w-full py-2.5 bg-blue-50 text-blue-600 text-sm font-semibold rounded-xl hover:bg-blue-100 transition-colors flex items-center justify-center gap-1.5">
                  <ShieldQuestion size={15} />
                  {currentSQ ? '질문 변경하기' : '질문 설정하기'}
                </button>
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-red-100 overflow-hidden">
              <div className="px-5 py-4 border-b border-red-100">
                <h2 className="font-bold text-red-600 text-sm">위험 구역</h2>
              </div>
              <div className="px-5 py-4 space-y-3">
                <p className="text-xs text-slate-500 leading-relaxed">
                  계정을 탈퇴하면 로그인할 수 없게 돼요.<br />
                  학습 기록은 선생님 계정에 그대로 유지됩니다.
                </p>
                <button onClick={() => { setShowDeleteModal(true); setDeleteConfirmText(''); setDeleteError('') }}
                  className="w-full py-2.5 bg-red-50 text-red-600 text-sm font-semibold rounded-xl hover:bg-red-100 transition-colors">
                  계정 탈퇴
                </button>
              </div>
            </div>
          </div>
        )}
      </main>

        {/* ── 시험 결과 로딩 오버레이 ── */}
        {loadingExamResult && (
          <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40">
            <div className="bg-white rounded-2xl px-8 py-6 text-center">
              <p className="text-slate-600 text-sm font-medium">불러오는 중...</p>
            </div>
          </div>
        )}

        {/* ── 시험 결과 상세 모달 ── */}
        {examResultModal && (
          <div className="fixed inset-0 z-[70] flex flex-col sm:items-center sm:justify-center sm:bg-black/40 sm:px-4">
            <div className="bg-white w-full h-full overflow-y-auto sm:h-auto sm:rounded-2xl sm:max-w-lg sm:max-h-[90vh]">
              {/* 헤더 */}
              <div className="sticky top-0 bg-white border-b border-slate-100 px-5 py-4 flex items-center gap-3 z-10">
                <button onClick={closeExamResult} className="text-slate-400 hover:text-slate-600"><ChevronLeft size={20} /></button>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-bold text-slate-800 truncate">{examResultModal.title}</p>
                  <div className="flex items-center gap-2 flex-wrap mt-0.5">
                    <p className="text-xs text-slate-400">
                      {examResultModal.isAbsent ? '결시' : examResultModal.myScore !== null ? `${examResultModal.myScore}점${examResultModal.maxScore ? ` / ${examResultModal.maxScore}점` : ''}` : '점수 없음'}
                    </p>
                    {examResultRankInfo && !examResultModal.isAbsent && (
                      <span className="text-xs font-semibold text-blue-600 bg-blue-50 px-1.5 py-0.5 rounded-full">
                        {examResultRankInfo.total}명 중 {examResultRankInfo.rank}위
                      </span>
                    )}
                  </div>
                </div>
                <button onClick={() => { setExamResultModal(null); setExamResultRankInfo(null) }} className="text-slate-400 hover:text-slate-600"><X size={20} /></button>
              </div>

              <div className="p-5 space-y-4">
                {/* 수동 시험 */}
                {examResultModal.examType === 'manual' && (
                  <>
                    <div className="bg-slate-50 rounded-2xl p-5 text-center space-y-2">
                      <p className="text-slate-500 text-sm">수동 입력 시험은 상세 결과가 없어요.</p>
                      {examResultModal.myScore !== null && (
                        <p className="text-2xl font-black text-blue-600">{examResultModal.myScore}점</p>
                      )}
                    </div>
                    {/* 일반 질문 섹션 */}
                    <div className="space-y-3">
                      <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide">질문</p>
                      {examInquiries.filter(i => i.question_id === null).map(inq => (
                        <div key={inq.id} className="space-y-2">
                          <div className="flex items-start gap-1.5">
                            <div className="bg-slate-100 rounded-2xl rounded-bl-sm px-4 py-2.5 text-sm text-slate-700 flex-1">{inq.body}</div>
                            {inq.exam_inquiry_replies.length === 0 && (
                              <button onClick={() => deleteInquiry(inq.id)} className="mt-1 p-1 text-slate-300 hover:text-red-400 transition-colors flex-shrink-0"><X size={14} /></button>
                            )}
                          </div>
                          {inq.exam_inquiry_replies.map(reply => (
                            <div key={reply.id} className="flex flex-col items-end gap-0.5">
                              <div className="bg-blue-600 text-white rounded-2xl rounded-br-sm px-4 py-2.5 text-sm max-w-[85%]">{reply.body}</div>
                              <p className="text-xs text-slate-400 pr-1">{reply.teacherName}</p>
                            </div>
                          ))}
                        </div>
                      ))}
                      {openInquiryFor === 'general' ? (
                        <div className="space-y-2">
                          <textarea value={inquiryText} onChange={e => setInquiryText(e.target.value)}
                            placeholder="시험에 대해 질문을 입력해주세요" rows={3}
                            className="w-full text-sm px-3 py-2 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none" />
                          <div className="flex gap-2">
                            <button onClick={() => submitInquiry(null)} disabled={submittingInquiry}
                              className="flex-1 py-2.5 bg-blue-600 text-white text-sm font-medium rounded-xl disabled:opacity-50">
                              {submittingInquiry ? '전송 중...' : '질문 보내기'}
                            </button>
                            <button onClick={() => { setOpenInquiryFor(null); setInquiryText('') }}
                              className="py-2.5 px-4 border border-slate-200 text-slate-600 text-sm rounded-xl">취소</button>
                          </div>
                        </div>
                      ) : (
                        <button onClick={() => { setOpenInquiryFor('general'); setInquiryText('') }}
                          className="w-full py-2.5 border border-dashed border-slate-300 rounded-xl text-sm text-slate-500 hover:text-blue-600 hover:border-blue-300 flex items-center justify-center gap-2 transition-colors">
                          <HelpCircle size={15} /> 질문하기
                        </button>
                      )}
                    </div>
                  </>
                )}

                {/* 자동 채점 — 공통 요약 그리드 */}
                {examResultModal.examType === 'auto' && (() => {
                  const correct = examResultModal.myAnswers.filter(a => a.is_correct).length
                  const wrong   = examResultModal.myAnswers.filter(a => a.is_correct === false).length
                  const total   = examResultModal.questions.filter(q => q.question_type !== 'group').length
                  return (
                    <div className="grid grid-cols-3 gap-3">
                      <div className="bg-emerald-50 rounded-xl p-3 text-center">
                        <p className="text-xl font-black text-emerald-600">{correct}</p>
                        <p className="text-xs text-slate-500 mt-0.5">맞힌 문제</p>
                      </div>
                      <div className="bg-red-50 rounded-xl p-3 text-center">
                        <p className="text-xl font-black text-red-500">{wrong}</p>
                        <p className="text-xs text-slate-500 mt-0.5">틀린 문제</p>
                      </div>
                      <div className="bg-slate-50 rounded-xl p-3 text-center">
                        <p className="text-xl font-black text-slate-600">{total}</p>
                        <p className="text-xs text-slate-500 mt-0.5">총 문제</p>
                      </div>
                    </div>
                  )
                })()}

                {/* 자동 채점 시험 — 정답 확인 불가 (never) */}
                {examResultModal.examType === 'auto' && !examResultModal.canReveal && (
                  <>
                    <div className="bg-amber-50 border border-amber-200 rounded-2xl px-4 py-3 flex items-start gap-2">
                      <span className="text-amber-500 mt-0.5">🔒</span>
                      <p className="text-xs text-amber-700">선생님이 정답 확인을 막아뒀어요. 맞힌 문제 수와 내 답만 확인할 수 있어요.</p>
                    </div>
                    {/* 문제별 내 답 (정답 숨김) */}
                    <div className="space-y-2">
                      {buildSortedAnswerableQs(examResultModal.questions).map((q) => {
                        const myAns = examResultModal.myAnswers.find(a => a.question_id === q.id)
                        const choices = examResultModal.choices.filter(c => c.question_id === q.id).sort((a, b) => a.choice_num - b.choice_num)
                        const isCorrect = myAns?.is_correct
                        return (
                          <div key={q.id} className={`rounded-xl border p-3 ${isCorrect ? 'border-emerald-200 bg-emerald-50' : isCorrect === false ? 'border-red-200 bg-red-50' : 'border-slate-200 bg-slate-50'}`}>
                            <div className="flex items-center gap-2 mb-1">
                              <span className={`text-xs font-bold whitespace-nowrap ${isCorrect ? 'text-emerald-600' : isCorrect === false ? 'text-red-500' : 'text-slate-400'}`}>
                                {q.question_label ?? q.order_num}번 {isCorrect ? '✓' : isCorrect === false ? '✗' : '—'}
                              </span>
                              <div className="ml-auto flex items-center gap-2">
                                <span className="text-xs text-slate-400">{q.score}점</span>
                                <button onClick={() => { setOpenInquiryFor(openInquiryFor === q.id ? null : q.id); setInquiryText('') }}
                                  className={`flex items-center gap-1 text-xs px-2 py-1 rounded-full font-medium transition-colors flex-shrink-0 ${openInquiryFor === q.id ? 'bg-slate-100 text-slate-500' : 'bg-blue-50 text-blue-600 hover:bg-blue-100'}`}>
                                  {openInquiryFor === q.id ? <X size={11} /> : <HelpCircle size={11} />}
                                  {openInquiryFor === q.id ? '닫기' : '질문'}
                                </button>
                              </div>
                            </div>
                            {q.question_text && <p className="text-xs text-slate-600 mb-2">{q.question_text}</p>}
                            <p className="text-xs text-slate-500">
                              내 답: <span className="font-semibold text-slate-700">
                                {myAns?.student_answer
                                  ? (q.question_type === 'multiple_choice'
                                    ? myAns.student_answer.split(',').map(n => `${n}번`).join(', ')
                                    : myAns.student_answer)
                                  : '미제출'}
                              </span>
                            </p>
                            <QuestionRate stat={examResultModal.questionStats?.find(st => st.question_id === q.id)} />
                            {/* 문제별 질문 — 기존 Q&A가 있거나 입력 중일 때만 표시 */}
                            {(() => {
                              const qInqs = examInquiries.filter(i => i.question_id === q.id)
                              const isOpen = openInquiryFor === q.id
                              if (!isOpen && qInqs.length === 0) return null
                              return (
                                <div className="mt-2 pt-2 border-t border-slate-200/60 space-y-1.5">
                                  {qInqs.map(inq => (
                                    <div key={inq.id} className="space-y-1">
                                      <div className="flex items-start gap-1">
                                        <div className="bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-700 break-words flex-1">{inq.body}</div>
                                        {inq.exam_inquiry_replies.length === 0 && (
                                          <button onClick={() => deleteInquiry(inq.id)} className="mt-0.5 p-0.5 text-slate-300 hover:text-red-400 transition-colors flex-shrink-0"><X size={12} /></button>
                                        )}
                                      </div>
                                      {inq.exam_inquiry_replies.map(reply => (
                                        <div key={reply.id} className="flex flex-col items-end gap-0.5">
                                          <div className="bg-blue-600 text-white rounded-xl px-3 py-2 text-xs max-w-[90%] break-words">{reply.body}</div>
                                          <p className="text-[10px] text-slate-400 pr-0.5">{reply.teacherName}</p>
                                        </div>
                                      ))}
                                    </div>
                                  ))}
                                  {isOpen && (
                                    <div className="flex gap-2 mt-1">
                                      <input value={inquiryText} onChange={e => setInquiryText(e.target.value)}
                                        onKeyDown={e => e.key === 'Enter' && submitInquiry(q.id)}
                                        placeholder="내용 없이 보내면 '질문 있어요'로 전송돼요"
                                        className="flex-1 min-w-0 text-sm px-3 py-2 rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-blue-400 placeholder:text-slate-300" />
                                      <button onClick={() => submitInquiry(q.id)} disabled={submittingInquiry}
                                        className="p-2 bg-blue-600 text-white rounded-xl disabled:opacity-50 flex-shrink-0"><Send size={14} /></button>
                                    </div>
                                  )}
                                </div>
                              )
                            })()}
                          </div>
                        )
                      })}
                    </div>
                  </>
                )}

                {/* 자동 채점 시험 — 정답 공개 (after_close 또는 revealed) */}
                {examResultModal.examType === 'auto' && examResultModal.canReveal && (
                  <>
                    {/* 문제별 정오 + 정답 */}
                    <div className="space-y-3">
                      {buildSortedAnswerableQs(examResultModal.questions).map((q) => {
                        const myAns = examResultModal.myAnswers.find(a => a.question_id === q.id)
                        const choices = examResultModal.choices.filter(c => c.question_id === q.id).sort((a, b) => a.choice_num - b.choice_num)
                        const correctList = examResultModal.correctAnswers.filter(c => c.question_id === q.id).sort((a, b) => a.order_num - b.order_num)
                        const isCorrect = myAns?.is_correct
                        return (
                          <div key={q.id} className={`rounded-xl border p-4 space-y-2 ${isCorrect ? 'border-emerald-200 bg-emerald-50' : isCorrect === false ? 'border-red-200 bg-red-50' : 'border-slate-200 bg-slate-50'}`}>
                            <div className="flex items-center gap-2">
                              <span className={`text-sm font-bold whitespace-nowrap ${isCorrect ? 'text-emerald-600' : isCorrect === false ? 'text-red-500' : 'text-slate-400'}`}>
                                {q.question_label ?? q.order_num}번 {isCorrect ? '✓ 정답' : isCorrect === false ? '✗ 오답' : '—'}
                              </span>
                              <div className="ml-auto flex items-center gap-2">
                                <span className="text-xs text-slate-400 whitespace-nowrap">{myAns?.score_earned ?? 0} / {q.score}점</span>
                                <button onClick={() => { setOpenInquiryFor(openInquiryFor === q.id ? null : q.id); setInquiryText('') }}
                                  className={`flex items-center gap-1 text-xs px-2 py-1 rounded-full font-medium transition-colors flex-shrink-0 ${openInquiryFor === q.id ? 'bg-slate-100 text-slate-500' : 'bg-blue-50 text-blue-600 hover:bg-blue-100'}`}>
                                  {openInquiryFor === q.id ? <X size={11} /> : <HelpCircle size={11} />}
                                  {openInquiryFor === q.id ? '닫기' : '질문'}
                                </button>
                              </div>
                            </div>
                            {q.question_text && <p className="text-sm text-slate-700">{q.question_text}</p>}
                            {/* 객관식 선택지 */}
                            {q.question_type === 'multiple_choice' && choices.length > 0 && (
                              <div className="space-y-1 mt-1">
                                {choices.map((c) => {
                                  const isMyChoice = myAns?.student_answer?.split(',').includes(String(c.choice_num)) ?? false
                                  const isCorrectChoice = correctList.some(cr => cr.answer_text === String(c.choice_num))
                                  return (
                                    <div key={c.choice_num} className={`flex items-center gap-2 px-2 py-1 rounded-lg text-xs ${isCorrectChoice ? 'bg-emerald-100 text-emerald-800 font-semibold' : isMyChoice ? 'bg-red-100 text-red-700' : 'text-slate-600'}`}>
                                      <span className="w-4 text-center font-medium">{c.choice_num}.</span>
                                      <span className="flex-1">{c.choice_text}</span>
                                      {isCorrectChoice && <span className="text-emerald-600">✓ 정답</span>}
                                      {isMyChoice && isCorrectChoice && <span className="text-emerald-600">· 내 답</span>}
                                      {isMyChoice && !isCorrectChoice && <span className="text-red-500">내 답</span>}
                                    </div>
                                  )
                                })}
                              </div>
                            )}
                            {/* 주관식 */}
                            {q.question_type === 'short_answer' && (
                              <div className="space-y-1 text-xs">
                                <p className="text-slate-500">내 답: <span className="font-semibold text-slate-700">{myAns?.student_answer ?? '미제출'}</span></p>
                                <p className="text-emerald-700">정답: <span className="font-semibold">{correctList.map(c => c.answer_text).join(' / ')}</span></p>
                              </div>
                            )}
                            <QuestionRate stat={examResultModal.questionStats?.find(st => st.question_id === q.id)} />
                            {/* 문제별 질문 — 기존 Q&A가 있거나 입력 중일 때만 표시 */}
                            {(() => {
                              const qInqs = examInquiries.filter(i => i.question_id === q.id)
                              const isOpen = openInquiryFor === q.id
                              if (!isOpen && qInqs.length === 0) return null
                              return (
                                <div className="pt-2 border-t border-slate-200/60 space-y-1.5">
                                  {qInqs.map(inq => (
                                    <div key={inq.id} className="space-y-1">
                                      <div className="flex items-start gap-1">
                                        <div className="bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-700 break-words flex-1">{inq.body}</div>
                                        {inq.exam_inquiry_replies.length === 0 && (
                                          <button onClick={() => deleteInquiry(inq.id)} className="mt-0.5 p-0.5 text-slate-300 hover:text-red-400 transition-colors flex-shrink-0"><X size={12} /></button>
                                        )}
                                      </div>
                                      {inq.exam_inquiry_replies.map(reply => (
                                        <div key={reply.id} className="flex flex-col items-end gap-0.5">
                                          <div className="bg-blue-600 text-white rounded-xl px-3 py-2 text-xs max-w-[90%] break-words">{reply.body}</div>
                                          <p className="text-[10px] text-slate-400 pr-0.5">{reply.teacherName}</p>
                                        </div>
                                      ))}
                                    </div>
                                  ))}
                                  {isOpen && (
                                    <div className="flex gap-2 mt-1">
                                      <input value={inquiryText} onChange={e => setInquiryText(e.target.value)}
                                        onKeyDown={e => e.key === 'Enter' && submitInquiry(q.id)}
                                        placeholder="내용 없이 보내면 '질문 있어요'로 전송돼요"
                                        className="flex-1 min-w-0 text-sm px-3 py-2 rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-blue-400 placeholder:text-slate-300" />
                                      <button onClick={() => submitInquiry(q.id)} disabled={submittingInquiry}
                                        className="p-2 bg-blue-600 text-white rounded-xl disabled:opacity-50 flex-shrink-0"><Send size={14} /></button>
                                    </div>
                                  )}
                                </div>
                              )
                            })()}
                          </div>
                        )
                      })}
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>
        )}

      <nav className="fixed bottom-0 left-0 right-0 bg-white border-t border-slate-200 flex z-[60] safe-area-bottom">
        {TABS.map(({ key, label, Icon }) => (
          <button key={key} onClick={() => { setExamResultModal(null); setLoadingExamResult(false); setTab(key) }}
            className={`flex-1 flex flex-col items-center gap-1 py-3 transition-colors ${tab===key?'text-blue-600':'text-slate-400 hover:text-slate-600'}`}>
            <Icon size={20} /><span className="text-xs font-medium">{label}</span>
          </button>
        ))}
      </nav>

      {/* 계정 탈퇴 모달 */}
      {showDeleteModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4">
          <div className="bg-white rounded-2xl w-full max-w-sm shadow-xl">
            <div className="p-5 border-b border-slate-100 flex items-center justify-between">
              <h2 className="font-bold text-slate-800">계정 탈퇴</h2>
              <button onClick={() => setShowDeleteModal(false)} className="text-slate-400 hover:text-slate-600"><X size={18} /></button>
            </div>
            <div className="p-5 space-y-4">
              <div className="bg-red-50 border border-red-100 rounded-xl px-4 py-3">
                <p className="text-xs text-red-700 leading-relaxed">
                  탈퇴 후에는 로그인할 수 없어요.<br />
                  아래에 <span className="font-bold">탈퇴</span>를 입력하고 버튼을 눌러주세요.
                </p>
              </div>
              <input value={deleteConfirmText} onChange={e => setDeleteConfirmText(e.target.value)}
                placeholder="탈퇴"
                className="w-full px-3 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-red-400" />
              {deleteError && <p className="text-red-500 text-xs bg-red-50 px-3 py-2 rounded-lg">{deleteError}</p>}
              <div className="flex gap-2">
                <button onClick={() => setShowDeleteModal(false)}
                  className="flex-1 py-2.5 border border-slate-200 text-slate-600 font-medium rounded-xl text-sm">취소</button>
                <button onClick={handleDeleteAccount} disabled={deleteConfirmText !== '탈퇴' || deleting}
                  className="flex-1 py-2.5 bg-red-500 text-white font-semibold rounded-xl text-sm disabled:opacity-40 hover:bg-red-600 transition-colors">
                  {deleting ? '처리 중...' : '탈퇴하기'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 보안 질문 설정 모달 */}
      {showSqModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4">
          <div className="bg-white rounded-2xl w-full max-w-sm shadow-xl">
            <div className="p-5 border-b border-slate-100 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShieldQuestion size={18} className="text-blue-500" />
                <h2 className="font-bold text-slate-800">비밀번호 찾기 질문</h2>
              </div>
              <button onClick={() => setShowSqModal(false)} className="text-slate-400 hover:text-slate-600"><X size={18} /></button>
            </div>
            {sqSaved ? (
              <div className="p-8 flex flex-col items-center gap-3">
                <div className="w-14 h-14 rounded-full bg-emerald-100 flex items-center justify-center"><Check size={28} className="text-emerald-600" /></div>
                <p className="font-bold text-slate-800">저장됐어요!</p>
              </div>
            ) : (
              <form onSubmit={handleSaveSQ} className="p-5 space-y-4">
                <div className="bg-blue-50 border border-blue-100 rounded-xl px-4 py-3">
                  <p className="text-xs text-blue-700 leading-relaxed">
                    본인만 알 수 있는 <span className="font-semibold">질문과 답변</span>을 만들어주세요.<br />
                    가장 잘 기억할 수 있는 것으로 설정하는 게 좋아요.
                  </p>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1.5">질문</label>
                  <input
                    type="text"
                    value={sqQuestion}
                    onChange={e => setSqQuestion(e.target.value)}
                    placeholder="예: 내 첫 번째 반려동물 이름은?"
                    required
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1.5">답변</label>
                  <input
                    type="text"
                    value={sqAnswer}
                    onChange={e => setSqAnswer(e.target.value)}
                    placeholder="가장 잘 기억할 수 있는 답변을 쓰세요"
                    required
                    autoComplete="off"
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400"
                  />
                  <p className="text-xs text-slate-400 mt-1.5">대·소문자 구분 없이 입력해도 돼요</p>
                </div>
                {sqError && <p className="text-red-500 text-xs bg-red-50 px-3 py-2 rounded-lg">{sqError}</p>}
                <div className="flex gap-2 pt-1">
                  <button type="button" onClick={() => setShowSqModal(false)}
                    className="flex-1 py-2.5 border border-slate-200 text-slate-600 font-medium rounded-xl text-sm">취소</button>
                  <button type="submit" disabled={sqSaving}
                    className="flex-1 py-2.5 bg-blue-600 text-white font-semibold rounded-xl hover:bg-blue-700 transition-colors text-sm disabled:opacity-50">
                    {sqSaving ? '저장 중...' : '저장'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* 비밀번호 변경 모달 (초기: 2단계 / 일반: 1단계) */}
      {showPwModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4">
          <div className="bg-white rounded-2xl w-full max-w-sm shadow-xl">
            <div className="p-5 border-b border-slate-100 flex items-center justify-between">
              <div className="flex items-center gap-2">
                {pwStep === 'sq'
                  ? <ShieldQuestion size={18} className="text-blue-500" />
                  : <KeyRound size={18} className="text-amber-500" />}
                <h2 className="font-bold text-slate-800">
                  {pwStep === 'sq' ? '비밀번호 찾기 질문 설정' : '비밀번호 변경'}
                </h2>
              </div>
              {/* mustChangePw 중엔 닫기 불가 */}
              {pwStep === 'pw' && !mustChangePw && (
                <button onClick={() => { setShowPwModal(false); setPwStep('pw') }} className="text-slate-400 hover:text-slate-600"><X size={18} /></button>
              )}
            </div>

            {/* 완료 화면 */}
            {pwStep === 'done' && (
              <div className="p-8 flex flex-col items-center gap-3">
                <div className="w-14 h-14 rounded-full bg-emerald-100 flex items-center justify-center"><Check size={28} className="text-emerald-600" /></div>
                <p className="font-bold text-slate-800">모두 완료됐어요!</p>
                <p className="text-xs text-slate-400 text-center">새 비밀번호와 비밀번호 찾기 질문이<br />저장됐어요.</p>
              </div>
            )}

            {/* STEP 1: 비밀번호 변경 */}
            {pwStep === 'pw' && (
              <form onSubmit={handleChangePw} className="p-5 space-y-4">
                <div className="bg-amber-50 border border-amber-100 rounded-xl px-4 py-3">
                  <p className="text-xs text-amber-700 leading-relaxed">
                    현재 <span className="font-semibold">초기 비밀번호</span>(전화번호 뒤 8자리)를 사용 중이에요.<br />
                    보안을 위해 새 비밀번호로 변경해주세요.
                  </p>
                </div>
                {mustChangePw && !currentSQ && (
                  <div className="flex items-center gap-1.5 text-xs text-blue-600 bg-blue-50 px-3 py-2 rounded-lg">
                    <ShieldQuestion size={13} />
                    <span>변경 후 비밀번호 찾기 질문도 설정해요 (필수)</span>
                  </div>
                )}
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1.5">새 비밀번호</label>
                  <div className="relative">
                    <input type={showNewPw?'text':'password'} value={newPw} onChange={e=>setNewPw(e.target.value)} placeholder="6자 이상" required
                      className="w-full px-3 py-2.5 pr-10 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-amber-400" />
                    <button type="button" onClick={()=>setShowNewPw(v=>!v)} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400">
                      {showNewPw?<EyeOff size={15}/>:<Eye size={15}/>}
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1.5">비밀번호 확인</label>
                  <div className="relative">
                    <input type={showConfirmPw?'text':'password'} value={confirmPw} onChange={e=>setConfirmPw(e.target.value)} placeholder="비밀번호 재입력" required
                      className="w-full px-3 py-2.5 pr-10 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-amber-400" />
                    <button type="button" onClick={()=>setShowConfirmPw(v=>!v)} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400">
                      {showConfirmPw?<EyeOff size={15}/>:<Eye size={15}/>}
                    </button>
                  </div>
                </div>
                {pwError && <p className="text-red-500 text-xs bg-red-50 px-3 py-2 rounded-lg">{pwError}</p>}
                <div className="flex gap-2 pt-1">
                  {!mustChangePw && (
                    <button type="button" onClick={() => { setShowPwModal(false); setPwStep('pw') }}
                      className="flex-1 py-2.5 border border-slate-200 text-slate-600 font-medium rounded-xl text-sm">취소</button>
                  )}
                  <button type="submit" disabled={pwSaving}
                    className="flex-1 py-2.5 bg-amber-500 text-white font-semibold rounded-xl hover:bg-amber-600 transition-colors text-sm disabled:opacity-50">
                    {pwSaving ? '변경 중...' : mustChangePw && !currentSQ ? '다음 →' : '변경하기'}
                  </button>
                </div>
                {mustChangePw && <p className="text-xs text-slate-400 text-center">비밀번호를 변경해야 이용할 수 있어요</p>}
              </form>
            )}

            {/* STEP 2: 보안 질문 설정 (mustChangePw + 미설정일 때만) */}
            {pwStep === 'sq' && (
              <form onSubmit={e => handleSaveSQ(e, true)} className="p-5 space-y-4">
                <div className="bg-blue-50 border border-blue-100 rounded-xl px-4 py-3">
                  <p className="text-xs text-blue-700 leading-relaxed">
                    비밀번호를 잊었을 때 본인 확인에 사용돼요.<br />
                    <span className="font-semibold">가장 잘 기억할 수 있는 질문과 답변</span>을 작성해주세요.
                  </p>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1.5">질문</label>
                  <input type="text" value={sqQuestion} onChange={e=>setSqQuestion(e.target.value)}
                    placeholder="예: 내 첫 번째 반려동물 이름은?" required
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1.5">답변</label>
                  <input type="text" value={sqAnswer} onChange={e=>setSqAnswer(e.target.value)}
                    placeholder="가장 잘 기억할 수 있는 답변을 쓰세요" required autoComplete="off"
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400" />
                  <p className="text-xs text-slate-400 mt-1.5">대·소문자 구분 없이 입력해도 돼요</p>
                </div>
                {sqError && <p className="text-red-500 text-xs bg-red-50 px-3 py-2 rounded-lg">{sqError}</p>}
                <button type="submit" disabled={sqSaving}
                  className="w-full py-2.5 bg-blue-600 text-white font-semibold rounded-xl hover:bg-blue-700 transition-colors text-sm disabled:opacity-50">
                  {sqSaving ? '저장 중...' : '저장하고 완료'}
                </button>
                <p className="text-xs text-slate-400 text-center">이 단계는 건너뛸 수 없어요</p>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start gap-2.5">
      <span className="text-xs text-slate-500 w-20 flex-shrink-0 pt-0.5">{label}</span>
      <span className="text-sm font-semibold text-slate-800">{value}</span>
    </div>
  )
}
function NoClass() {
  return <div className="bg-white rounded-2xl border border-slate-200 p-6 text-center text-slate-400 text-sm">배정된 반 정보가 없어요</div>
}

function LivesIconsStudent({ lives, max = 5 }: { lives: number; max?: number }) {
  if (lives === 0) return <span className="text-xs text-slate-400 font-semibold">0개</span>
  if (lives > 0) {
    const count = Math.min(lives, max)
    const overflow = lives > max ? lives - max : 0
    return (
      <span className="flex items-center gap-0.5">
        {Array.from({ length: count }).map((_, i) => <Heart key={i} size={12} className="text-red-500 fill-red-500" />)}
        {overflow > 0 && <span className="text-xs font-bold text-red-500 ml-0.5">+{overflow}</span>}
      </span>
    )
  }
  const count = Math.min(Math.abs(lives), max)
  const overflow = Math.abs(lives) > max ? Math.abs(lives) - max : 0
  return (
    <span className="flex items-center gap-0.5">
      {Array.from({ length: count }).map((_, i) => <Skull key={i} size={12} className="text-slate-700 fill-slate-700" />)}
      {overflow > 0 && <span className="text-xs font-bold text-slate-700 ml-0.5">-{overflow}</span>}
    </span>
  )
}

function rankMedalS(rank: number) {
  if (rank === 1) return '🥇'
  if (rank === 2) return '🥈'
  if (rank === 3) return '🥉'
  return String(rank)
}

function StudentBillboardCard({ billboard, minLives, showLast }: {
  billboard: { rank: number; name: string; lives: number }[]
  minLives: number | null
  showLast: boolean
}) {
  return (
    <div className="bg-white rounded-2xl border border-amber-200 overflow-hidden">
      <div className="bg-gradient-to-r from-amber-50 to-yellow-50 px-4 py-3 border-b border-amber-100 flex items-center gap-2">
        <span className="text-base">🏅</span>
        <p className="font-bold text-amber-800 text-sm">목숨 빌보드</p>
        <p className="text-xs text-amber-500 ml-auto">1~5위</p>
      </div>
      {billboard.length === 0 ? (
        <div className="px-4 py-6 text-center text-sm text-slate-400">데이터가 없어요</div>
      ) : (
        <div className="divide-y divide-slate-50">
          {billboard.map((entry, i) => (
            <div key={i} className={`flex items-center gap-3 px-4 py-3 ${entry.rank === 1 ? 'bg-amber-50/50' : ''}`}>
              <span className={`w-8 text-center flex-shrink-0 ${entry.rank <= 3 ? 'text-base' : 'text-xs font-bold text-slate-400'}`}>
                {rankMedalS(entry.rank)}
              </span>
              <span className={`flex-1 text-sm font-semibold ${entry.rank === 1 ? 'text-amber-700' : 'text-slate-700'}`}>{entry.name}</span>
              <LivesIconsStudent lives={entry.lives} />
            </div>
          ))}
        </div>
      )}
      {showLast && minLives !== null && (
        <div className="border-t border-dashed border-slate-200 px-4 py-3 bg-slate-50/50">
          <p className="text-xs text-slate-500 flex items-center gap-1 flex-wrap">
            가장 목숨이 적은 학생은
            <span className="inline-flex items-center gap-0.5 font-semibold text-slate-700">
              <LivesIconsStudent lives={minLives} max={10} />
              &nbsp;{minLives}개
            </span>
            예요.
          </p>
        </div>
      )}
    </div>
  )
}
