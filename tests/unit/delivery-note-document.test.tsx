import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { DeliveryNoteDocument } from "@/features/delivery-notes/DeliveryNoteDocument"
import type { DeliveryNoteDetail } from "@/lib/delivery-notes/api"

const detail: DeliveryNoteDetail = {
  delivery_note: {
    id: "dn-1",
    delivery_note_number: "DN-20261221-000028",
    order_id: "ord-1",
    shop_id: "shop-1",
    branch_id: "g1",
    status: "generated",
    version: 1,
    idempotency_key: "key",
    created_by: "user-1",
    generated_at: "2026-12-21T05:00:00Z",
    generated_by: "user-1",
    sent_at: null,
    sent_by: null,
    acknowledged_at: null,
    acknowledged_by: null,
    voided_at: null,
    voided_by: null,
    void_reason: null,
    created_at: "2026-12-21T05:00:00Z",
    updated_at: "2026-12-21T05:00:00Z",
  },
  order: {
    id: "ord-1",
    order_number: "SO-20261221-000043",
    status: "verified",
    shop_id: "shop-1",
    branch_id: "g1",
  },
  shop: { id: "shop-1", name: "VARIETY", phone: null, address: null },
  godown: { id: "g1", code: "G1", name: "Godown-1" },
  lines: [
    {
      id: "line-1",
      product_id: "p1",
      requested_cases: 1,
      sku: "KERA-COIL-500ML-PCH",
      product_name: "Kera Coconut Oil 500ml Pouch",
      created_at: "2026-12-21T05:00:00Z",
      case_rate: 400,
      line_amount: 400,
      gst_rate: 5,
      hsn_sac_code: "1513",
    },
    {
      id: "line-2",
      product_id: "p2",
      requested_cases: 2,
      sku: "KERA-CMPOW-100G",
      product_name: "Kera Coconut Milk Powder 100g",
      created_at: "2026-12-21T05:00:01Z",
      case_rate: 480,
      line_amount: 960,
      gst_rate: 5,
      hsn_sac_code: "0402",
    },
  ],
  total_amount: 1360,
  events: [],
}

describe("delivery note document", () => {
  it("prints the GST rate, case rate, line amount, and total amount", () => {
    render(<DeliveryNoteDocument detail={detail} />)

    expect(screen.getAllByText("5 %")).toHaveLength(2)
    expect(screen.getAllByText("400.00")).toHaveLength(2)
    expect(screen.getByText("480.00")).toBeInTheDocument()
    expect(screen.getByText("960.00")).toBeInTheDocument()
    expect(screen.getByText("₹ 1,360.00")).toBeInTheDocument()
    expect(screen.getAllByText("3 cases")).toHaveLength(2)
    expect(
      screen.getByText("Indian Rupees One Thousand Three Hundred Sixty Only"),
    ).toBeInTheDocument()
    expect(screen.getByRole("img", { name: "Payment QR code" })).toBeInTheDocument()
  })

  it("prints the saved bank QR when Statutory has one", () => {
    render(
      <DeliveryNoteDocument
        detail={detail}
        billDetails={{ bank_branch: "THOPPUMPADY", payment_qr: "upi://pay?pa=test@bank" }}
      />,
    )
    expect(screen.getByRole("img", { name: "Payment QR code" })).toBeInTheDocument()
  })

  it("prints the route-day date before the note is scheduled", () => {
    render(
      <DeliveryNoteDocument
        detail={detail}
        deliveryDate="2026-12-26"
        deliveryPersonName="Ambady P Ajith"
        vehicleLabel="Veero · KL-43-S-7528"
      />,
    )

    expect(screen.getByText("26-Dec-26")).toBeInTheDocument()
    expect(screen.getByText("Ambady P Ajith")).toBeInTheDocument()
    expect(screen.getByText("Veero · KL-43-S-7528")).toBeInTheDocument()
  })

  it("leaves GST and amounts blank when the catalog has no rate", () => {
    render(
      <DeliveryNoteDocument
        detail={{
          ...detail,
          total_amount: null,
          lines: detail.lines.map((line) => ({
            ...line,
            case_rate: null,
            line_amount: null,
            gst_rate: null,
            hsn_sac_code: null,
          })),
        }}
      />,
    )

    expect(screen.getAllByText("—").length).toBeGreaterThan(4)
    expect(screen.queryByText("5 %")).not.toBeInTheDocument()
  })

  it("stamps the note only after the Store Keeper accepts it", () => {
    const { rerender } = render(<DeliveryNoteDocument detail={detail} />)
    expect(screen.queryByLabelText("Received verified")).not.toBeInTheDocument()
    rerender(
      <DeliveryNoteDocument
        detail={{
          ...detail,
          delivery_note: {
            ...detail.delivery_note,
            status: "acknowledged",
            acknowledged_at: "2026-12-21T20:00:00Z",
          },
        }}
      />,
    )
    expect(screen.getByLabelText("Received verified")).toHaveTextContent(
      "22-Dec-26",
    )
  })
})
