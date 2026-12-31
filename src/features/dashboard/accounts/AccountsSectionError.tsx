/** One card failed. The rest of the page stays on screen. */
export function AccountsSectionError({
  message,
  onRetry,
}: {
  message: string
  onRetry: () => void
}) {
  return (
    <div className="rounded-xl bg-red-50 px-3 py-3 text-[13px] text-red-900">
      <p role="alert">{message}</p>
      <button type="button" className="mt-2 font-medium underline" onClick={onRetry}>
        Retry
      </button>
    </div>
  )
}
