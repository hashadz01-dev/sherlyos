import {
  accountsBillStepAmountDisplay,
  accountsCountPhrase,
  formatAccountsCount,
  type AccountsOverview,
} from "@/lib/reports/accounts-overview"

/** Four connected circles. Zero gets a grey outline. A missing Tally table shows Not set up. */
export function AccountsBillSteps({ data }: { data: AccountsOverview }) {
  if (!data.bills.visible) {
    return (
      <section className="flex min-h-[12rem] items-center rounded-2xl bg-white p-4 text-[13px] text-[#51607a] ring-1 ring-slate-200/80">
        Bills are not available.
      </section>
    )
  }
  const steps = data.bills.steps ?? []
  const unfinished = data.bills.unfinished ?? 0

  return (
    <section className="rounded-2xl bg-white p-4 ring-1 ring-slate-200/80">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold text-[#0f1b33]">Bills still to finish</h2>
        <span className="text-[13px] text-[#51607a]">
          {accountsCountPhrase(unfinished, "delivery", "deliveries")}, each counted once
        </span>
      </div>
      <ol className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {steps.map((step, index) => {
          const empty = step.count === 0
          const unset = step.step === "tally_number" && !step.setup
          const display = accountsBillStepAmountDisplay(step)
          return (
            <li key={step.step} className="relative text-center text-[13.5px] text-[#51607a]">
              {index > 0 ? (
                // 3px line sits on the vertical middle of the 50px circles.
                <span
                  aria-hidden="true"
                  className="absolute top-[25px] right-1/2 hidden h-[3px] w-full -translate-y-1/2 bg-[#dfe9fb] sm:block"
                />
              ) : null}
              <span
                className={`relative z-10 mx-auto mb-2 grid size-[50px] shrink-0 place-items-center rounded-full text-[20px] font-bold not-italic ${
                  empty || unset
                    ? "border-2 border-[#c5d0e0] bg-white text-[#51607a]"
                    : "bg-[#2f6fe0] text-white"
                }`}
              >
                {unset ? "—" : formatAccountsCount(step.count)}
              </span>
              <span className="block">{step.label}</span>
              <b className="mt-0.5 block text-[17px] text-[#0f1b33]">
                {unset ? "Not set up" : display.amountText}
              </b>
              <span>{unset ? "Tally numbers are not recorded yet" : step.holder}</span>
              {!unset
                ? display.notes.map((note) => (
                    <span key={note} className="mt-0.5 block">
                      {note}
                    </span>
                  ))
                : null}
            </li>
          )
        })}
      </ol>
    </section>
  )
}
