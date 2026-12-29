import type { Locale } from "@/i18n.config";

/**
 * Landing-page copy, fully localized for the three admin locales.
 * Kept beside the page (not in the dashboard dictionaries) so marketing
 * copy can change without touching product strings. No pricing figures:
 * LOOP9 has no public price list in the repo, so the CTA routes to sign-in.
 */
export interface LandingCopy {
  nav: { how: string; states: string; visibility: string; pricing: string };
  login: string;
  getStarted: string;
  hero: {
    eyebrow: string;
    titleA: string;
    titleB: string;
    sub: string;
    secondary: string;
    cards: { state: string; detail: string; time: string }[];
    strip: string[];
  };
  how: {
    eyebrow: string;
    title: string;
    steps: { title: string; body: string }[];
  };
  states: {
    eyebrow: string;
    title: string;
    rows: { name: string; body: string; meta: string }[];
  };
  visibility: {
    eyebrow: string;
    title: string;
    body: string;
    alertTitle: string;
    alertBody: string;
    timeline: string[];
  };
  ops: {
    eyebrow: string;
    title: string;
    cards: { title: string; body: string }[];
  };
  pricing: {
    eyebrow: string;
    title: string;
    body: string;
    features: string[];
    note: string;
  };
  footer: { tagline: string; rights: string };
}

export const landingCopy: Record<Locale, LandingCopy> = {
  en: {
    nav: { how: "How it works", states: "States", visibility: "Visibility", pricing: "Pricing" },
    login: "Log in",
    getStarted: "Get started",
    hero: {
      eyebrow: "Field-team time tracking",
      titleA: "Every shift.",
      titleB: "In the loop.",
      sub: "Clock in, break, drive, done. LOOP9 keeps field teams, projects and hours in one live view — no spreadsheet chase at the end of the week.",
      secondary: "See how it works",
      cards: [
        { state: "Working", detail: "Site A · Riverside", time: "07:42" },
        { state: "Driving", detail: "Route 4 · next site", time: "08:15" },
        { state: "On break", detail: "Back at 13:00", time: "12:30" },
        { state: "Stopped", detail: "Day total 8h 12m", time: "17:04" },
      ],
      strip: ["Live presence", "GPS-checked clock-ins", "Leave & projects included"],
    },
    how: {
      eyebrow: "How it works",
      title: "Three taps. Whole day covered.",
      steps: [
        {
          title: "Clock in on site",
          body: "The crew taps in from the phone. A geofence around the project confirms they are actually there.",
        },
        {
          title: "Switch states as the day moves",
          body: "Working, break, driving — one tap each. The state machine keeps every minute in the right bucket.",
        },
        {
          title: "Hours land in the dashboard",
          body: "Managers see the day live, and timesheets are ready when payroll asks. Nothing to re-type.",
        },
      ],
    },
    states: {
      eyebrow: "Shift states",
      title: "Four states. That's the whole system.",
      rows: [
        { name: "Working", body: "On site, on the clock, assigned to a project.", meta: "since 07:42" },
        { name: "Break", body: "Paused, not counted. Resumes with one tap.", meta: "30 min" },
        { name: "Driving", body: "Travel time tracked separately from site time.", meta: "Route 4" },
        { name: "Stopped", body: "Day closed. Totals, overtime and leave already settled.", meta: "8h 12m" },
      ],
    },
    visibility: {
      eyebrow: "Live visibility",
      title: "See the day while it's happening.",
      body: "Presence, open shifts and project staffing update in real time. If a shift is still open at the end of the day, LOOP9 flags it before it becomes a payroll problem.",
      alertTitle: "Shift still open",
      alertBody: "Site B · clocked in 06:58 · no stop yet",
      timeline: ["06:00", "09:00", "12:00", "15:00", "18:00"],
    },
    ops: {
      eyebrow: "Operations",
      title: "Leave, projects, materials. Same loop.",
      cards: [
        {
          title: "Leave without the paper",
          body: "Vacation, sick days and half-days with an approval flow — approved leave blocks clock-ins automatically.",
        },
        {
          title: "Projects with people attached",
          body: "Assignments, tasks, clients and vehicles per project, so hours always land on the right job.",
        },
        {
          title: "Materials on the record",
          body: "What was used on site is logged against the project, next to the hours it took.",
        },
      ],
    },
    pricing: {
      eyebrow: "Pricing",
      title: "One plan. Every crew.",
      body: "Time tracking, leave, projects, materials and the live admin dashboard — one system for the whole operation, on phone and desktop.",
      features: ["Mobile clock-in with geofencing", "Live presence dashboard", "Leave approvals", "Projects, tasks & materials"],
      note: "Already have an account? Sign in and pick up where the day left off.",
    },
    footer: {
      tagline: "The operating system for modern field work.",
      rights: "LOOP9 — field-team time tracking.",
    },
  },
  de: {
    nav: { how: "So funktioniert's", states: "Status", visibility: "Live-Ansicht", pricing: "Preise" },
    login: "Anmelden",
    getStarted: "Los geht's",
    hero: {
      eyebrow: "Zeiterfassung für Außenteams",
      titleA: "Jede Schicht.",
      titleB: "Im Loop.",
      sub: "Einstempeln, Pause, Fahrt, fertig. LOOP9 hält Außenteams, Projekte und Stunden in einer Live-Ansicht — ohne Tabellenjagd am Wochenende.",
      secondary: "So funktioniert's",
      cards: [
        { state: "Arbeitet", detail: "Baustelle A · Riverside", time: "07:42" },
        { state: "Fährt", detail: "Route 4 · nächste Baustelle", time: "08:15" },
        { state: "Pause", detail: "Zurück um 13:00", time: "12:30" },
        { state: "Beendet", detail: "Tagessumme 8 Std. 12 Min.", time: "17:04" },
      ],
      strip: ["Live-Anwesenheit", "GPS-geprüfte Einstempelungen", "Urlaub & Projekte inklusive"],
    },
    how: {
      eyebrow: "So funktioniert's",
      title: "Drei Taps. Der ganze Tag steht.",
      steps: [
        {
          title: "Vor Ort einstempeln",
          body: "Das Team stempelt per Handy ein. Ein Geofence um das Projekt bestätigt, dass sie wirklich da sind.",
        },
        {
          title: "Status wechseln, wie der Tag läuft",
          body: "Arbeiten, Pause, Fahren — je ein Tap. Die Statuslogik sortiert jede Minute in den richtigen Topf.",
        },
        {
          title: "Stunden landen im Dashboard",
          body: "Manager sehen den Tag live, und die Stundenzettel sind fertig, wenn die Lohnabrechnung fragt. Nichts abzutippen.",
        },
      ],
    },
    states: {
      eyebrow: "Schichtstatus",
      title: "Vier Status. Das ist das ganze System.",
      rows: [
        { name: "Arbeitet", body: "Vor Ort, eingestempelt, einem Projekt zugeordnet.", meta: "seit 07:42" },
        { name: "Pause", body: "Pausiert, wird nicht gezählt. Weiter geht's mit einem Tap.", meta: "30 Min." },
        { name: "Fährt", body: "Fahrzeit wird getrennt von der Zeit vor Ort erfasst.", meta: "Route 4" },
        { name: "Beendet", body: "Tag geschlossen. Summen, Überstunden und Urlaub bereits geklärt.", meta: "8 Std. 12 Min." },
      ],
    },
    visibility: {
      eyebrow: "Live-Ansicht",
      title: "Den Tag sehen, während er läuft.",
      body: "Anwesenheit, offene Schichten und Projektbesetzung aktualisieren sich in Echtzeit. Ist eine Schicht am Tagesende noch offen, meldet LOOP9 das, bevor es ein Lohnproblem wird.",
      alertTitle: "Schicht noch offen",
      alertBody: "Baustelle B · eingestempelt 06:58 · noch kein Stopp",
      timeline: ["06:00", "09:00", "12:00", "15:00", "18:00"],
    },
    ops: {
      eyebrow: "Betrieb",
      title: "Urlaub, Projekte, Material. Derselbe Loop.",
      cards: [
        {
          title: "Urlaub ohne Papier",
          body: "Urlaub, Krankheit und halbe Tage mit Genehmigungsablauf — genehmigter Urlaub blockiert Einstempelungen automatisch.",
        },
        {
          title: "Projekte mit Leuten dran",
          body: "Zuordnungen, Aufgaben, Kunden und Fahrzeuge pro Projekt, damit Stunden immer auf dem richtigen Auftrag landen.",
        },
        {
          title: "Material auf dem Zettel",
          body: "Was vor Ort verbraucht wurde, wird am Projekt verbucht — direkt neben den Stunden dafür.",
        },
      ],
    },
    pricing: {
      eyebrow: "Preise",
      title: "Ein Plan. Jede Crew.",
      body: "Zeiterfassung, Urlaub, Projekte, Material und das Live-Dashboard — ein System für den ganzen Betrieb, auf Handy und Desktop.",
      features: ["Mobiles Einstempeln mit Geofencing", "Live-Anwesenheits-Dashboard", "Urlaubsgenehmigungen", "Projekte, Aufgaben & Material"],
      note: "Schon ein Konto? Melden Sie sich an und machen Sie da weiter, wo der Tag aufgehört hat.",
    },
    footer: {
      tagline: "Das Betriebssystem für moderne Arbeit im Feld.",
      rights: "LOOP9 — Zeiterfassung für Außenteams.",
    },
  },
  zh: {
    nav: { how: "工作原理", states: "状态", visibility: "实时视图", pricing: "价格" },
    login: "登录",
    getStarted: "开始使用",
    hero: {
      eyebrow: "外勤团队工时追踪",
      titleA: "每一个班次。",
      titleB: "都在环中。",
      sub: "打卡、休息、驾驶、收工。LOOP9 将外勤团队、项目和工时放在一个实时视图中——周末不用再追电子表格。",
      secondary: "查看工作原理",
      cards: [
        { state: "工作中", detail: "A 工地 · Riverside", time: "07:42" },
        { state: "驾驶中", detail: "4 号路线 · 下一工地", time: "08:15" },
        { state: "休息中", detail: "13:00 返回", time: "12:30" },
        { state: "已结束", detail: "全天共 8 小时 12 分", time: "17:04" },
      ],
      strip: ["实时在岗状态", "GPS 校验打卡", "包含休假与项目"],
    },
    how: {
      eyebrow: "工作原理",
      title: "三次点按。全天搞定。",
      steps: [
        {
          title: "在现场打卡",
          body: "团队用手机打卡。项目周围的地理围栏确认他们确实在现场。",
        },
        {
          title: "随工作切换状态",
          body: "工作、休息、驾驶——各点一次。状态机把每一分钟放进正确的类别。",
        },
        {
          title: "工时进入仪表盘",
          body: "管理者实时看到全天情况，工资核算需要时工时表已经备好。无需重新录入。",
        },
      ],
    },
    states: {
      eyebrow: "班次状态",
      title: "四种状态。这就是整个系统。",
      rows: [
        { name: "工作中", body: "在现场、已打卡、分配到项目。", meta: "自 07:42" },
        { name: "休息", body: "暂停，不计入工时。点一次即可继续。", meta: "30 分钟" },
        { name: "驾驶", body: "驾驶时间与现场时间分开记录。", meta: "4 号路线" },
        { name: "已结束", body: "全天关闭。总计、加班和休假已结算。", meta: "8 小时 12 分" },
      ],
    },
    visibility: {
      eyebrow: "实时视图",
      title: "在事情发生时就看到全天。",
      body: "在岗、未结束班次和项目人员实时更新。如果班次在一天结束时仍未关闭，LOOP9 会在它变成工资问题之前标记出来。",
      alertTitle: "班次仍未结束",
      alertBody: "B 工地 · 06:58 打卡 · 尚未结束",
      timeline: ["06:00", "09:00", "12:00", "15:00", "18:00"],
    },
    ops: {
      eyebrow: "运营",
      title: "休假、项目、材料。同一个环。",
      cards: [
        {
          title: "无纸休假",
          body: "年假、病假和半天假带审批流程——已批准的休假会自动阻止打卡。",
        },
        {
          title: "项目与人员绑定",
          body: "每个项目的分配、任务、客户和车辆，让工时始终落到正确的工作上。",
        },
        {
          title: "材料有记录",
          body: "现场使用的材料记在项目下，就在所用工时旁边。",
        },
      ],
    },
    pricing: {
      eyebrow: "价格",
      title: "一个方案。所有团队。",
      body: "工时追踪、休假、项目、材料和实时管理仪表盘——手机和桌面一个系统搞定整个运营。",
      features: ["带地理围栏的移动打卡", "实时在岗仪表盘", "休假审批", "项目、任务与材料"],
      note: "已有账户？登录后从今天停下的地方继续。",
    },
    footer: {
      tagline: "现代外勤工作的操作系统。",
      rights: "LOOP9 — 外勤团队工时追踪。",
    },
  },
};
