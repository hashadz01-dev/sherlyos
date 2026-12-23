/**
 * Create and edit drafts for the six blueprint damage scenarios.
 * Submit always goes through submit_damage_report. Isolation and custody
 * remain backend fail-closed gates; this page never posts stock.
 */
import { useCallback, useEffect, useMemo, useState } from "react"
import { Link, useNavigate, useParams } from "react-router"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { AppModal } from "@/components/shared/AppModal"
import { LoadingBlock } from "@/components/shared/LoadingState"
import { PageHeader } from "@/components/shared/PageHeader"
import { StatusBadge } from "@/components/shared/StatusBadge"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { DamageEvidenceUploader } from "@/features/damage/components/DamageEvidenceUploader"
import {
  DamageLineEditor,
  type ClaimingDamageReport,
} from "@/features/damage/components/DamageLineEditor"
import { DamageReadinessBanner } from "@/features/damage/components/DamageReadinessBanner"
import { DamageScenarioPicker } from "@/features/damage/components/DamageScenarioPicker"
import { DamageSourcePicker } from "@/features/damage/components/DamageSourcePicker"
import { DamageSubmitReview } from "@/features/damage/components/DamageSubmitReview"
import { useDamageAccess } from "@/features/damage/hooks/use-damage-access"
import {
  clearCreateIdempotencyKey,
  createIdempotencyKey,
  emptySourceRefs,
  submitIdempotencyKey,
  toReportLineInputs,
  validateDraftLines,
  type DraftLine,
  type InboundLineCap,
  type SourceRefs,
} from "@/features/damage/utils/draft"
import { inboundReceiptAvailability } from "@/features/damage/utils/quantities"
import {
  damageStatusTone,
  formatDamageStatus,
  impliedDamageReason,
} from "@/features/damage/utils/labels"
import { formatGodownLabel } from "@/lib/warehouse/labels"
import {
  collectSubmitBlockers,
  mapDamageMutationError,
  scenarioSubmitHint,
} from "@/features/damage/utils/submit"
import { useStockLocations } from "@/features/inventory/location-options"
import { useAuth } from "@/hooks/use-auth"
import { useDocumentTitle } from "@/hooks/use-document-title"
import {
  createDamageReport,
  getDamageReport,
  getDamageStockHoldReadyStatus,
  listDamageReports,
  listShopReturnReceiveGodowns,
  submitDamageReport,
  updateDamageReport,
  type DamageSourceCatalogs,
  type DamageSourceItem,
} from "@/lib/damage/api"
import { isEditableDamageStatus, type DamageScenario } from "@/lib/damage/rules"
import { registerUnsavedWork } from "@/lib/pwa/unsaved-work"
import { notify } from "@/lib/utilities/notify"

function sourceLabelOf(
  item: DamageSourceItem | null,
  refs: SourceRefs,
  report?: {
    receipt_number?: string | null
    picking_request_number?: string | null
    dispatch_number?: string | null
    shop_name?: string | null
  } | null,
) {
  if (item?.label) return item.label
  // A saved draft reloads without the picker row, so use the report's document number.
  if (report?.receipt_number) return report.receipt_number
  if (refs.receiptId) return `Receipt ${refs.receiptId.slice(0, 8)}`
  if (report?.picking_request_number) return report.picking_request_number
  if (refs.pickingRequestId)
    return `Packing ${refs.pickingRequestId.slice(0, 8)}`
  if (report?.dispatch_number) return report.dispatch_number
  if (refs.dispatchId) return `Dispatch ${refs.dispatchId.slice(0, 8)}`
  if (report?.shop_name) return report.shop_name
  if (refs.shopId) return `Shop ${refs.shopId.slice(0, 8)}`
  return ""
}

function DamageReportEditor({
  mode,
  reportId,
}: {
  mode: "create" | "edit"
  reportId?: string
}) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const access = useDamageAccess()
  const auth = useAuth()
  const locations = useStockLocations()
  const userId = auth.session?.user.id
  // Salesperson shop-return uses the deployed receiving-godown RPC because
  // branch reads can be hidden from that role. Store Keepers may use it too.
  const receiveGodowns = useQuery({
    queryKey: ["shop-return-receive-godowns"],
    queryFn: listShopReturnReceiveGodowns,
    enabled:
      access.isShopReturnReporterOnly ||
      access.availableScenarios.includes("shop_return"),
  })

  const [scenarioChoice, setScenarioChoice] = useState<DamageScenario | "">("")
  const [godownId, setGodownId] = useState("")
  const [source, setSource] = useState<DamageSourceItem | null>(null)
  const [catalogs, setCatalogs] = useState<DamageSourceCatalogs>({})
  const [refs, setRefs] = useState<SourceRefs>(emptySourceRefs())
  const [lines, setLines] = useState<DraftLine[]>([])
  const [notes, setNotes] = useState("")
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState<"save" | "submit" | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [savedId, setSavedId] = useState(reportId ?? "")
  const [ambiguousSubmit, setAmbiguousSubmit] = useState(false)

  const existing = useQuery({
    queryKey: ["damage-report", savedId],
    queryFn: () => getDamageReport(savedId),
    enabled: savedId !== "",
  })
  // Backend RPC is authoritative; short staleTime + focus refetch so a
  // cutover is visible without a hard reload. Never enable submit from a
  // client-only constant.
  const readiness = useQuery({
    queryKey: ["damage-hold-ready"],
    queryFn: getDamageStockHoldReadyStatus,
    enabled: access.canOpenDamage,
    staleTime: 15_000,
    refetchOnWindowFocus: true,
  })

  const report = existing.data ?? null
  // Salesperson create: only shop_return is permitted — treat as selected.
  const scenario: DamageScenario | "" =
    scenarioChoice ||
    (mode === "create" &&
    access.availableScenarios.length === 1 &&
    access.availableScenarios[0]
      ? access.availableScenarios[0]
      : "")
  const setScenario = setScenarioChoice
  const stockHoldReady = readiness.data?.stock_hold_ready === true
  // Shop return never shows a godown picker. Other scenarios still choose a site.
  const showGodownSelect = scenario !== "shop_return"
  const godownOptions = showGodownSelect
    ? (locations.branches.data ?? [])
    : (receiveGodowns.data ?? [])
  const editable =
    !report ||
    (isEditableDamageStatus(report.status) &&
      report.reporter_user_id === userId)

  useDocumentTitle(
    mode === "create"
      ? "New damage report"
      : report
        ? `Edit ${report.report_number}`
        : "Edit damage report",
  )

  useEffect(() => {
    if (!report || dirty) return
    setScenario(report.scenario)
    setGodownId(report.godown_id)
    setNotes(report.notes ?? "")
    setRefs({
      receiptId: report.receipt_id,
      pickingRequestId: report.picking_request_id,
      dispatchId: report.dispatch_id,
      orderId: report.order_id,
      shopId: report.shop_id,
    })
    setLines(
      report.lines.map((line) => ({
        key: line.id,
        product_id: line.product_id,
        product_sku: line.product_sku,
        product_name: line.product_name,
        quantity_cases: String(line.quantity_cases),
        // Existing drafts keep their notes. The line reason now follows the scenario.
        damage_reason: impliedDamageReason(report.scenario) || line.damage_reason,
        crate_id: line.crate_id ?? "",
        crate_code: line.crate_code ?? "",
        lot_id: line.lot_id ?? "",
        notes: line.notes ?? "",
        receipt_line_id: line.receipt_line_id ?? "",
      })),
    )
  }, [report, dirty])

  // create_damage_report still requires target_godown. Shop return hides the
  // picker, so assign the first active receive godown for new drafts only.
  useEffect(() => {
    if (scenario !== "shop_return" || report) return
    const options = receiveGodowns.data ?? []
    if (options.length === 0) return
    setGodownId((current) =>
      current && options.some((row) => row.id === current)
        ? current
        : (options[0]?.id ?? ""),
    )
  }, [scenario, receiveGodowns.data, report])

  useEffect(() => {
    if (!dirty) return
    const onLeave = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ""
    }
    window.addEventListener("beforeunload", onLeave)
    return () => window.removeEventListener("beforeunload", onLeave)
  }, [dirty])

  // Let the PWA update flow warn before a reload discards this draft.
  useEffect(() => {
    if (!dirty) return
    return registerUnsavedWork("damage-report-editor")
  }, [dirty])

  const markDirty = useCallback(() => {
    setDirty(true)
    setActionError(null)
  }, [])

  const onSelectSource = useCallback(
    (
      item: DamageSourceItem,
      nextCatalogs: DamageSourceCatalogs,
      nextRefs: SourceRefs,
      meta?: { hydrate?: boolean },
    ) => {
      setCatalogs(nextCatalogs)
      setRefs(nextRefs)
      // Hydrating an existing draft must keep its lines. A real source change
      // still drops incompatible quantities so counted-cases cannot linger.
      setSource((previous) => {
        if (previous && previous.id !== item.id) {
          setLines([])
        }
        return item
      })
      if (!meta?.hydrate) markDirty()
      // A second create on the same dispatch would miss this reporter's open draft.
      if (
        mode === "create" &&
        !meta?.hydrate &&
        item.open_draft_id
      ) {
        void navigate(`/damage/${item.open_draft_id}/edit`)
      }
    },
    [markDirty, mode, navigate],
  )

  const inboundScenario =
    scenario === "refill_supply" || scenario === "unloading"
  const claims = useQuery({
    queryKey: ["damage-reports", godownId, scenario, "inbound-claims"],
    queryFn: () =>
      listDamageReports({
        page: 1,
        pageSize: 50,
        targetGodown: godownId,
        scenario: scenario || null,
      }),
    enabled: inboundScenario && Boolean(godownId),
  })
  const claimingReports: ClaimingDamageReport[] = useMemo(() => {
    const receiptId = source?.receipt_id ?? source?.id ?? refs.receiptId
    if (!receiptId) return []
    return (claims.data?.items ?? [])
      .filter(
        (row) =>
          row.receipt_id === receiptId &&
          row.id !== report?.id &&
          row.status !== "cancelled" &&
          row.status !== "rejected",
      )
      .map((row) => ({
        id: row.id,
        report_number: row.report_number,
        status: row.status,
      }))
  }, [claims.data, source, refs.receiptId, report?.id])

  const savedOwnByReceiptLine = useMemo(() => {
    const own: Record<string, number> = {}
    for (const line of report?.lines ?? []) {
      if (!line.receipt_line_id) continue
      own[line.receipt_line_id] =
        (own[line.receipt_line_id] ?? 0) + Number(line.quantity_cases || 0)
    }
    return own
  }, [report?.lines])

  const savedOwnByTransitGrain = useMemo(() => {
    const own: Record<string, number> = {}
    for (const line of report?.lines ?? []) {
      const grain = `${line.product_id}:${line.crate_id ?? ""}:${line.lot_id ?? ""}`
      own[grain] = (own[grain] ?? 0) + Number(line.quantity_cases || 0)
    }
    return own
  }, [report?.lines])

  const transitRemainingByGrain = useMemo(() => {
    const remaining: Record<string, number> = {}
    if (scenario !== "transit") return remaining
    for (const sourceLine of source?.lines ?? []) {
      const grain = `${sourceLine.product_id}:${sourceLine.crate_id ?? ""}:${sourceLine.lot_id ?? ""}`
      const listed = sourceLine.remaining_cases ?? sourceLine.reserved_cases ?? 0
      const own = savedOwnByTransitGrain[grain] ?? 0
      const reserved = sourceLine.reserved_cases ?? listed + own
      remaining[grain] = Math.min(reserved, listed + own)
    }
    return remaining
  }, [scenario, source?.lines, savedOwnByTransitGrain])

  const inboundCaps = useMemo(() => {
    const caps: Record<string, InboundLineCap> = {}
    for (const sourceLine of source?.lines ?? []) {
      if (!sourceLine.receipt_line_id) continue
      const available = inboundReceiptAvailability({
        damagedCases: sourceLine.damaged_cases ?? 0,
        alreadyReported: sourceLine.already_reported ?? 0,
        ownQuantity: savedOwnByReceiptLine[sourceLine.receipt_line_id] ?? 0,
      })
      caps[sourceLine.receipt_line_id] = {
        damagedCases: available.damagedCases,
        remaining: available.remaining,
        claimingNumbers: claimingReports.map((row) => row.report_number),
      }
    }
    return caps
  }, [source?.lines, savedOwnByReceiptLine, claimingReports])

  const lotAvailableById = useMemo(() => {
    const map: Record<string, number> = {}
    for (const lot of catalogs.lots ?? []) {
      map[lot.lot_id] = lot.available_cases
    }
    return map
  }, [catalogs.lots])

  // Every scenario stores its own line reason; the form no longer asks.
  const scenarioReason = impliedDamageReason(scenario)
  const linesForSave = scenarioReason
    ? lines.map((line) =>
        line.damage_reason === scenarioReason
          ? line
          : { ...line, damage_reason: scenarioReason },
      )
    : lines
  const lineErrors = scenario
    ? validateDraftLines(scenario, linesForSave, inboundCaps, {
        requireStorageLot: catalogs.dual_write_enabled === true,
        lotAvailableById,
        transitRemainingByGrain,
      })
    : []
  // Godown reminder first for picker scenarios, then product/line checks.
  const formReminders: string[] = []
  if (showGodownSelect && scenario && !godownId) {
    formReminders.push("Select a godown.")
  }
  if (scenario && (godownId || !showGodownSelect)) {
    formReminders.push(...lineErrors)
  } else if (
    scenario &&
    showGodownSelect &&
    !godownId &&
    lineErrors.includes("Add at least one damaged product.")
  ) {
    formReminders.push("Add at least one damaged product.")
  }
  const sourceSelected =
    scenario === "storage"
      ? Boolean(godownId)
      : Boolean(
          refs.receiptId ||
          refs.pickingRequestId ||
          refs.dispatchId ||
          refs.shopId,
        )
  const blockers = collectSubmitBlockers({
    scenario,
    stockHoldReady,
    linesValid: lineErrors.length === 0,
    sourceSelected,
    finalizedEvidence: (report?.evidence ?? []).filter((row) => row.finalized)
      .length,
    custodyConfirmed: report?.physical_custody_confirmed === true,
    status: report?.status,
  })

  async function refreshReport(id = savedId) {
    if (!id) return
    await queryClient.invalidateQueries({ queryKey: ["damage-report", id] })
    await existing.refetch()
  }

  async function saveDraft(options?: { replaceUrl?: boolean }) {
    if (!scenario) {
      setActionError("Select a scenario.")
      return null
    }
    if (!godownId) {
      setActionError(
        scenario === "shop_return"
          ? "Receiving godown is still loading. Try again in a moment."
          : "Select a godown.",
      )
      return null
    }
    if (lineErrors.length > 0) {
      setActionError(lineErrors[0] ?? "Correct the damaged products.")
      return null
    }
    if (busy) return null
    setBusy("save")
    setActionError(null)
    try {
      const payload = {
        scenario,
        targetGodown: godownId,
        reportLines: toReportLineInputs(linesForSave),
        notes: notes.trim() || null,
        receiptId: refs.receiptId,
        pickingRequestId: refs.pickingRequestId,
        dispatchId: refs.dispatchId,
        orderId: refs.orderId,
        shopId: refs.shopId,
      }
      const saved = report
        ? await updateDamageReport({
            targetReport: report.id,
            expectedVersion: report.version,
            reportLines: payload.reportLines,
            notes: payload.notes,
            receiptId: payload.receiptId,
            pickingRequestId: payload.pickingRequestId,
            dispatchId: payload.dispatchId,
            orderId: payload.orderId,
            shopId: payload.shopId,
          })
        : await createDamageReport({
            ...payload,
            idempotencyKey: createIdempotencyKey(userId),
          })
      clearCreateIdempotencyKey(userId)
      setSavedId(saved.id)
      setDirty(false)
      queryClient.setQueryData(["damage-report", saved.id], saved)
      notify.success(
        report
          ? `${saved.report_number} saved`
          : `Draft ${saved.report_number} created`,
      )
      // Photo attach on /damage/new must keep this form mounted until upload
      // finishes. The Save draft button still moves to the edit URL.
      if (options?.replaceUrl !== false && mode === "create" && !reportId) {
        await navigate(`/damage/${saved.id}/edit`, { replace: true })
      }
      return saved
    } catch (caught) {
      setActionError(mapDamageMutationError(caught, "save"))
      return null
    } finally {
      setBusy(null)
    }
  }

  async function submitSaved() {
    const current = report ?? (await saveDraft())
    if (!current) return
    if (ambiguousSubmit) {
      await refreshReport(current.id)
      setAmbiguousSubmit(false)
      setActionError(
        "Report state refreshed. Confirm the status before submitting again.",
      )
      return
    }
    if (busy) return
    setBusy("submit")
    setActionError(null)
    try {
      const submitted = await submitDamageReport(
        current.id,
        current.version,
        submitIdempotencyKey(current.id),
      )
      setDirty(false)
      queryClient.setQueryData(["damage-report", submitted.id], submitted)
      await queryClient.invalidateQueries({ queryKey: ["damage-hold-ready"] })
      const heldCases = (submitted.holds ?? [])
        .filter((hold) => hold.status === "active" || hold.status === "transferred")
        .reduce((sum, hold) => sum + hold.quantity_cases, 0)
      notify.success(
        heldCases > 0
          ? `${submitted.report_number} submitted — ${heldCases} case(s) isolated from picking`
          : `${submitted.report_number} submitted`,
      )
      await navigate(`/damage/${submitted.id}`)
    } catch (caught) {
      const message = mapDamageMutationError(caught, "submit")
      setActionError(message)
      if (/may have been received/i.test(message)) {
        setAmbiguousSubmit(true)
      }
    } finally {
      setBusy(null)
      setConfirmOpen(false)
    }
  }

  if (access.loading) {
    return <LoadingBlock label="Checking access" />
  }

  if (!access.canCreate) {
    return (
      <p role="alert" className="text-sm text-destructive">
        You do not have permission to create or edit damage reports.
      </p>
    )
  }

  if (mode === "edit" && existing.isLoading) {
    return <LoadingBlock label="Loading damage report" />
  }

  if (mode === "edit" && existing.error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {existing.error.message}
      </p>
    )
  }

  if (mode === "edit" && report && !editable) {
    return (
      <section className="grid gap-3">
        <p role="alert" className="text-sm text-destructive">
          This report cannot be edited. Only the reporter may change a draft or
          returned report.
        </p>
        <Button asChild variant="outline">
          <Link to={`/damage/${report.id}`}>Open report</Link>
        </Button>
      </section>
    )
  }

  return (
    <section className="grid min-w-0 max-w-full gap-4 sm:gap-5">
      <PageHeader
        title={
          mode === "create"
            ? "New damage report"
            : report
              ? `Edit ${report.report_number}`
              : "Edit damage report"
        }
        description="Save a draft, attach private photo evidence, then submit. Stock is never posted from this screen."
        action={
          <div className="flex w-full min-w-0 flex-wrap gap-2 sm:w-auto">
            {report ? (
              <StatusBadge tone={damageStatusTone[report.status]}>
                {formatDamageStatus(report.status)}
              </StatusBadge>
            ) : (
              <StatusBadge tone="neutral">Unsaved</StatusBadge>
            )}
            <Button asChild variant="outline" className="w-full sm:w-auto">
              <Link to={report ? `/damage/${report.id}` : "/damage/reports"}>
                Cancel
              </Link>
            </Button>
          </div>
        }
      />

      {readiness.data ? (
        <DamageReadinessBanner stockHoldReady={stockHoldReady} />
      ) : null}
      {scenarioSubmitHint(scenario, stockHoldReady) ? (
        <p className="text-sm text-muted-foreground">
          {scenarioSubmitHint(scenario, stockHoldReady)}
        </p>
      ) : null}

      <DamageScenarioPicker
        value={scenario}
        allowed={access.availableScenarios}
        disabled={Boolean(report) || busy !== null}
        onChange={(next) => {
          setScenario(next)
          // Only shop return hides the picker. Entering it clears so the
          // receive-godown effect can assign; leaving it needs a fresh pick.
          if (next === "shop_return" || scenario === "shop_return") {
            setGodownId("")
          }
          setSource(null)
          setCatalogs({})
          setRefs(emptySourceRefs())
          setLines([])
          markDirty()
        }}
      />

      {/* Godown sits under scenario — required for every scenario except shop return. */}
      {showGodownSelect ? (
        <Label
          className="grid max-w-sm gap-2 text-sm font-medium"
          htmlFor="damage-godown"
        >
          Godown
          <select
            id="damage-godown"
            className="h-10 rounded-lg border border-input bg-transparent px-2.5 text-sm font-normal"
            value={godownId}
            disabled={Boolean(report) || busy !== null}
            onChange={(event) => {
              setGodownId(event.target.value)
              setSource(null)
              setCatalogs({})
              setRefs(emptySourceRefs())
              setLines([])
              markDirty()
            }}
          >
            <option value="">Select godown</option>
            {godownOptions.map((branch) => (
              <option key={branch.id} value={branch.id}>
                {formatGodownLabel({ code: branch.code, name: branch.name })}
              </option>
            ))}
          </select>
        </Label>
      ) : null}

      {scenario && godownId ? (
        <DamageSourcePicker
          scenario={scenario}
          godownId={godownId}
          selectedId={
            source?.id ||
            refs.shopId ||
            refs.receiptId ||
            refs.dispatchId ||
            refs.pickingRequestId ||
            ""
          }
          hydrateOnMatch={Boolean(
            (refs.shopId ||
              refs.receiptId ||
              refs.dispatchId ||
              refs.pickingRequestId) &&
              !source,
          )}
          disabled={busy !== null}
          onSelect={onSelectSource}
          onCatalogs={setCatalogs}
          selectedLabel={
            source?.label || report?.shop_name || ""
          }
        />
      ) : null}

      {scenario &&
      (scenario !== "shop_return" ||
        Boolean(source?.id || refs.shopId)) ? (
        <DamageLineEditor
          scenario={scenario}
          source={source}
          catalogs={catalogs}
          lines={lines}
          disabled={busy !== null}
          savedOwnByReceiptLine={savedOwnByReceiptLine}
          savedOwnByTransitGrain={savedOwnByTransitGrain}
          claimingReports={claimingReports}
          onChange={(next) => {
            setLines(next)
            markDirty()
          }}
        />
      ) : null}

      {formReminders.length > 0 ? (
        <ul className="grid gap-1 text-sm text-destructive" role="list">
          {formReminders.map((message) => (
            <li key={message}>{message}</li>
          ))}
        </ul>
      ) : null}

      <Label className="grid min-w-0 gap-2 text-sm font-medium">
        Report notes
        <textarea
          className="min-h-20 w-full min-w-0 max-w-full rounded-xl border bg-transparent px-3 py-2 text-sm"
          maxLength={500}
          value={notes}
          disabled={busy !== null}
          onChange={(event) => {
            setNotes(event.target.value)
            markDirty()
          }}
        />
      </Label>

      <DamageEvidenceUploader
        report={report}
        disabled={busy !== null || !editable}
        ensureDraft={() => saveDraft({ replaceUrl: false })}
        onUploaded={async (id) => {
          await refreshReport(id)
          if (mode === "create" && !reportId && id) {
            await navigate(`/damage/${id}/edit`, { replace: true })
          }
        }}
      />

      {/*
        Custody confirmation lives on the detail page after submit.
        The draft editor never confirms custody.
      */}

      <DamageSubmitReview
        scenario={scenario}
        sourceLabel={sourceLabelOf(source, refs, report)}
        lines={lines}
        notes={notes}
        evidenceCount={
          (report?.evidence ?? []).filter((row) => row.finalized).length
        }
        blockers={blockers}
      />

      {actionError ? (
        <p role="alert" className="text-sm text-destructive">
          {actionError}
        </p>
      ) : null}

      <div className="flex min-w-0 max-w-full flex-col gap-2 sm:flex-row sm:flex-wrap">
        <Button
          type="button"
          className="w-full sm:w-auto"
          // After a successful save, the draft matches the form until a field changes.
          disabled={busy !== null || !dirty}
          onClick={() => void saveDraft()}
        >
          {busy === "save" ? "Saving…" : "Save draft"}
        </Button>
        <Button
          type="button"
          variant="outline"
          className="w-full sm:w-auto"
          disabled={busy !== null || blockers.length > 0}
          onClick={() => setConfirmOpen(true)}
        >
          Review and submit
        </Button>
      </div>

      <AppModal
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="Submit damage report"
        description="Submission calls the trusted backend RPC. Stock postings are not performed in the browser."
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              onClick={() => setConfirmOpen(false)}
            >
              Back
            </Button>
            <Button
              type="button"
              disabled={busy !== null}
              onClick={() => void submitSaved()}
            >
              {busy === "submit" ? "Submitting…" : "Submit report"}
            </Button>
          </>
        }
      >
        <p className="text-sm">
          {sourceLabelOf(source, refs, report)} · {lines.length} line
          {lines.length === 1 ? "" : "s"}
        </p>
      </AppModal>
    </section>
  )
}

export function NewDamageReportPage() {
  return <DamageReportEditor mode="create" />
}

export function EditDamageReportPage() {
  const { reportId = "" } = useParams()
  return <DamageReportEditor mode="edit" reportId={reportId} />
}
