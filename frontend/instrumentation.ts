/** Üretim sunucusu açılışı: SPY gamma gözlem kaydını, Günlük Plan sürüm zamanlayıcısını, opsiyon arşivi kilitleyicisini, gerçek prim arşivini, emir masasını (Tradier sandbox), öğrenme (saat sonu analizi), 3DTE adayları (14:00–16:00 motor tetikleri), SPY Opsiyon günlük arşivi ve Hunter (scalp simülasyonu) zamanlayıcılarını başlatır. Yerel geliştirme ve build bu kayda yazmaz. */
export async function register() {
  if (
    process.env.NEXT_RUNTIME !== "nodejs"
    || process.env.NODE_ENV !== "production"
    || process.platform !== "linux"
    || process.env.NEXT_PHASE === "phase-production-build"
  ) return;
  const { startGexScheduler } = await import("./lib/spyengine/gexScheduler");
  startGexScheduler();
  const { startDayPlanScheduler } = await import("./lib/spyengine/dayPlanScheduler");
  startDayPlanScheduler();
  const { startTop100Scheduler } = await import("./lib/top100Scheduler");
  startTop100Scheduler();
  const { startOptArchiveScheduler } = await import("./lib/spyengine/optArchiveScheduler");
  startOptArchiveScheduler();
  const { startOptPremScheduler } = await import("./lib/spyengine/optPremScheduler");
  startOptPremScheduler();
  const { startBarScheduler } = await import("./lib/spyengine/barScheduler");
  startBarScheduler();
  const { startDayCtxScheduler } = await import("./lib/spyengine/dayStyleStore");
  startDayCtxScheduler();
  const { startOrderDeskScheduler } = await import("./lib/spyengine/orderDeskScheduler");
  startOrderDeskScheduler();
  const { startLearnScheduler } = await import("./lib/spyengine/learnScheduler");
  startLearnScheduler();
  const { startOvernightScheduler } = await import("./lib/spyengine/overnightScheduler");
  startOvernightScheduler();
  const { startHunter } = await import("./lib/hunter/store");
  startHunter();
  const { startFollow } = await import("./lib/spyengine/followStore");
  startFollow();
  const { startExperience } = await import("./lib/spyengine/experienceStore");
  startExperience();
  const { startPulse } = await import("./lib/spyengine/pulseStore");
  startPulse();
  const { startSpyOptArchive } = await import("./lib/spyopt/archive");
  startSpyOptArchive();
  const { startOptChef } = await import("./lib/optchef/store");
  startOptChef();
}
