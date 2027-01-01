/**
 * User-facing help manual for SherlysOS godown work.
 * Copy follows the live screens and button names so staff can follow along.
 */
import type { HelpSection, HelpTopic } from "@/features/help/types"

export const HELP_MANUAL_TITLE = "SherlysOS Help Manual"
export const HELP_MANUAL_SUBTITLE = "Godown operations user manual"
export const HELP_MANUAL_VERSION = "Ver 1.0"

export const helpTopics: HelpTopic[] = [
  {
    id: "welcome",
    title: "How to use this manual",
    section: "Getting started",
    summary: "Open a chapter from the table of contents, search for a task, and follow the numbered steps on the live screen.",
    keywords: ["help", "guide", "manual", "contents", "print"],
    blocks: [
      {
        type: "p",
        text: "This manual explains how to use SherlysOS in the godown. Each chapter matches a real screen. Button names in the steps are the same names you will see in the app. After you sign in, open Help manual from the footer. Every chapter is there to read.",
      },
      { type: "h", text: "What this manual covers" },
      {
        type: "list",
        items: [
          "Order to Delivery — shop order, Accounts check, packing, dispatch, and proof of delivery.",
          "Damage Management — record damaged cases, verify them, and keep damaged stock isolated.",
          "Stock Receiving — record a supplier delivery and post accepted cartons only after Accounts verification.",
          "Daily Stock Verification — count crates, recount a mismatch, and close the check without overwriting inventory.",
          "Stock screens — look up crate balances, move cases between crates, and read history.",
        ],
      },
    ],
  },
  {
    id: "sign-in",
    title: "Sign in and find your way",
    section: "Getting started",
    summary: "Sign in with the email and password Admin gave you, then use the blue sidebar to open each module.",
    keywords: ["login", "password", "sidebar", "overview", "sign out"],
    blocks: [
      {
        type: "steps",
        items: [
          "Open SherlysOS and sign in with your own email and password. Do not share a login.",
          "After sign-in you land on Overview. The cards show the work waiting in your godown.",
          "Use the left sidebar. Search menu if you cannot see a name.",
          "On a phone, tap the menu button in the top bar to open the same sidebar.",
          "Open Profile at the bottom of the sidebar for your own attendance and leave.",
          "Use Sign out when you leave a shared godown computer.",
        ],
      },
      { type: "open", to: "/", label: "Open Overview" },
    ],
  },
  {
    id: "roles",
    title: "Who does which job",
    section: "Getting started",
    summary: "Each role owns one part of the godown flow. The next person cannot skip the previous control.",
    keywords: ["role", "store keeper", "godown manager", "accounts", "salesperson", "driver"],
    blocks: [
      {
        type: "table",
        headers: ["Role", "Main godown work"],
        rows: [
          ["Salesperson", "Create and submit shop orders for assigned shops. Report shop-return damage when allowed."],
          ["Accounts", "Verify or hold shop orders. Verify supplier receipts. Review invoice-note drafts."],
          ["Office Manager", "Create delivery notes, plan route days, and assign vehicle, driver, and helpers."],
          ["Godown Manager", "Accept run sheets, allocate packing, review daily counts, and manage damage at the godown."],
          ["Store Keeper", "Receive supplier stock, pack orders, confirm dispatch handover, count crates, and record receiving or loading damage."],
          ["Delivery Person", "Acknowledge the invoice copy, confirm stock is on the vehicle, deliver, and record proof of delivery."],
          ["Admin", "Maintain employees, godowns, and access. Monitor work. Does not replace the operating roles."],
          ["Developer", "Has every Admin feature. Reviews changes and recommendations sent from Help."],
        ],
      },
      {
        type: "note",
        text: "Inventory never changes just because someone typed a new quantity on a list. Stock moves only when a posted receipt, dispatch, transfer, opening stock, or approved adjustment is saved.",
      },
    ],
  },
  {
    id: "warehouse-layout",
    title: "Godown, zone, crate, and cases",
    section: "Getting started",
    summary: "Stock lives in crates. Every receipt, count, pack, and transfer uses whole carton cases.",
    keywords: ["godown", "zone", "crate", "cases", "pieces", "sku"],
    blocks: [
      {
        type: "p",
        text: "A godown is a physical warehouse. Inside it, stock is stored as Zone → Crate → Product. SherlysOS counts whole carton cases. Loose pieces convert to cases only when they fill a complete case.",
      },
      {
        type: "list",
        items: [
          "System cases are the quantity already in the ledger. Do not type over that figure.",
          "Physical cases are what you counted in the crate.",
          "A crate can hold more than one product. Count each product line.",
          "Empty crates still appear in a daily count so you can confirm they are empty.",
        ],
      },
      { type: "open", to: "/masters/locations", label: "Open Godown locations" },
      { type: "open", to: "/inventory", label: "Open Inventory" },
    ],
  },
  {
    id: "if-something-fails",
    title: "If a step is blocked",
    section: "Getting started",
    summary: "Read the message on the page. Most blocks mean an earlier control is unfinished, not that the app is broken.",
    keywords: ["error", "blocked", "permission", "help"],
    blocks: [
      {
        type: "table",
        headers: ["What you see", "What to do"],
        rows: [
          ["A button is missing", "Your role does not own that step. Ask the person who does."],
          ["Page not found", "Use the sidebar. Do not guess a web address."],
          ["Receiving proof is required", "Attach a photo on the receipt, wait until it finishes uploading, then submit."],
          ["Lot attributions required", "Save lot cases that total accepted cases."],
          ["Open verification already exists", "Finish or close the current daily count first."],
          ["Recount required", "Recount the mismatched crate before submit or close."],
          ["Select vehicle, driver, and helper", "Office Manager must save the crew on the route day."],
          ["Isolation not ready", "Save the damage draft and wait. Do not edit inventory to compensate."],
        ],
      },
      {
        type: "p",
        text: "If the message still does not make sense, note the screen name, the document number, and the exact message, then tell your supervisor. Do not repeat a confirm button that posts stock.",
      },
    ],
  },
  {
    id: "otd-overview",
    title: "Order to Delivery — overview",
    section: "Order to Delivery",
    summary: "A shop order moves from capture to proof of delivery. Inventory deducts only when dispatch is confirmed.",
    keywords: ["order", "delivery", "workflow", "branch 1"],
    blocks: [
      {
        type: "p",
        text: "Order to Delivery is the path from a shop request to goods arriving at the shop. Follow the steps in order. Later screens stay blocked until the earlier control is done.",
      },
      {
        type: "steps",
        items: [
          "Salesperson or Accounts creates the order and submits it.",
          "Accounts verifies the order, or holds it for correction. This check does not change stock.",
          "Office Manager creates the delivery note and sends it with the route plan.",
          "Godown Manager accepts the run sheet.",
          "Godown Manager allocates packing. Store Keeper packs the order.",
          "Office Manager assigns vehicle, driver, and helpers on the delivery plan.",
          "Store Keeper confirms dispatch. Stock leaves the godown at this point.",
          "Invoice note is prepared from the dispatched quantity. Driver acknowledges the copy and confirms stock is on the vehicle.",
          "Driver records proof of delivery, a partial delivery, or a failed delivery.",
        ],
      },
      {
        type: "note",
        text: "Ordered cases stay as the shop asked. Packing, dispatch, and delivery each keep their own quantity. Do not edit the original order to hide a shortage.",
      },
      { type: "open", to: "/orders", label: "Open Orders" },
    ],
  },
  {
    id: "otd-orders",
    title: "Create and submit a shop order",
    section: "Order to Delivery",
    summary: "Save a draft, check the shop and cases, then submit so Accounts can review it.",
    keywords: ["new order", "draft", "submit order", "shop"],
    blocks: [
      {
        type: "p",
        text: "Use Orders when a shop needs stock. You can only pick shops your login is allowed to see.",
      },
      {
        type: "steps",
        items: [
          "Open Orders and tap New order.",
          "Choose the shop and the godown that will supply the order.",
          "Add each product and the number of whole cases.",
          "Save the draft if you are not ready. A draft is not yet with Accounts.",
          "When the lines are correct, open the order and tap Submit order.",
          "Watch the Delivery procedure list on the order. It shows which step is current.",
        ],
      },
      {
        type: "note",
        text: "If Accounts holds the order, read the hold reason, correct the draft, and submit again. Do not create a second order for the same request unless Accounts asks you to.",
      },
      { type: "open", to: "/orders/new", label: "Open New order" },
    ],
  },
  {
    id: "otd-verification",
    title: "Accounts order verification",
    section: "Order to Delivery",
    summary: "Accounts checks packing-eligible stock, then verifies or holds the submitted order.",
    keywords: ["order verification", "verify order", "hold", "accounts"],
    blocks: [
      {
        type: "steps",
        items: [
          "Open Order verification. Submitted orders wait in this queue.",
          "Open the order and read the shop, godown, and case lines.",
          "Read Packing-eligible availability. Eligible cases are what packing can cover, not a free edit of warehouse stock.",
          "If the order can go ahead, tap Verify order.",
          "If the order must be corrected, enter a Hold reason and hold it. The creator can then edit and resubmit.",
          "Cancel only when the shop request should stop.",
        ],
      },
      {
        type: "note",
        text: "Verify and hold do not reserve or deduct crates. After verify, the message on the order says Office Manager allocates the delivery date and sends the delivery note.",
      },
      { type: "open", to: "/orders/verification", label: "Open Order verification" },
    ],
  },
  {
    id: "otd-delivery-notes",
    title: "Delivery notes and the delivery plan",
    section: "Order to Delivery",
    summary: "Office Manager sends notes the day before. Godown Manager accepts the run sheet before packing.",
    keywords: ["delivery note", "delivery plan", "run sheet", "send to store keeper"],
    blocks: [
      { type: "h", text: "Office Manager" },
      {
        type: "steps",
        items: [
          "Open Delivery plan. Verified orders wait to be placed on a route day.",
          "Open the route day, add the orders, and create the delivery notes.",
          "Select vehicle, driver, and at least one helper. The plan cannot be sent without that crew.",
          "Tap Send to Store Keeper. The godown then sees the run sheet.",
          "Open Day delivery note to print every shop due that day on one sheet.",
        ],
      },
      { type: "h", text: "Godown Manager" },
      {
        type: "steps",
        items: [
          "Open Delivery plan and find the sent run sheet.",
          "Review the notes, vehicle, and crew.",
          "Tap Accept run sheet. Packing cannot start until the sheet is accepted.",
        ],
      },
      {
        type: "note",
        text: "Opening a delivery note shows the consolidated delivery note for that driver's run: every shop on the same day and driver, with quantity, place, PIN, signature, and status. Prices stay on the tax invoice. The document does not move stock.",
      },
      { type: "open", to: "/delivery-plan", label: "Open Delivery plan" },
      { type: "open", to: "/deliveries", label: "Open Delivery notes" },
      { type: "open", to: "/deliveries/day", label: "Open Day delivery note" },
    ],
  },
  {
    id: "otd-packing",
    title: "Allocate and pack the order",
    section: "Order to Delivery",
    summary: "Godown Manager reserves crate stock. Store Keeper packs and marks the order ready for dispatch.",
    keywords: ["packing", "picking", "allocate", "start packing", "ready for dispatch"],
    blocks: [
      {
        type: "p",
        text: "Packing is not a sidebar item. Open it from the accepted run sheet or from the order. Allocation is a hold on crates. It is not yet a stock deduction.",
      },
      { type: "h", text: "Godown Manager — allocate" },
      {
        type: "steps",
        items: [
          "Open the packing queue for the accepted order.",
          "Tap Allocate and preview which crates and lots will be reserved.",
          "Confirm the allocation. The Store Keeper can then start packing.",
        ],
      },
      { type: "h", text: "Store Keeper — pack" },
      {
        type: "steps",
        items: [
          "Open the packing request.",
          "Tap Start packing.",
          "Pick from the reserved crates. Confirm the packed cases for each line.",
          "When every line is confirmed, tap Ready for dispatch.",
        ],
      },
      {
        type: "note",
        text: "If a crate cannot supply the reserved cases, stop and tell the Godown Manager. Do not pack a different product to make the numbers match.",
      },
    ],
  },
  {
    id: "otd-dispatch",
    title: "Confirm dispatch",
    section: "Order to Delivery",
    summary: "Store Keeper confirms handover. Inventory deducts once, at this step.",
    keywords: ["dispatch", "confirm dispatch", "handover", "vehicle"],
    blocks: [
      {
        type: "p",
        text: "Dispatch uses the driver, helpers, and vehicle already saved on the delivery plan. Do not retype a different crew on this screen.",
      },
      {
        type: "steps",
        items: [
          "Open Dispatch. Orders appear after packing is Ready for dispatch.",
          "Open the order and check the packed cases, vehicle, driver, and helpers.",
          "Take the store photo if the screen asks for it.",
          "Tap Confirm dispatch and confirm the warning. This permanently deducts the dispatched cases.",
          "After confirm, the dispatch moves to Dispatched. Open Invoice notes next.",
        ],
      },
      {
        type: "note",
        text: "Confirm dispatch cannot be undone from the list. If the packed cases are wrong, stop before you confirm and send the order back through packing.",
      },
      { type: "open", to: "/dispatch", label: "Open Dispatch" },
    ],
  },
  {
    id: "otd-invoices",
    title: "Invoice notes",
    section: "Order to Delivery",
    summary: "Prepare the tax invoice from the confirmed dispatch, then send the driver copy.",
    keywords: ["invoice note", "send to driver", "tax invoice", "gst"],
    blocks: [
      {
        type: "steps",
        items: [
          "Open Invoice notes.",
          "Prepare the invoice from a confirmed dispatch. The billable cases come from what left the godown.",
          "Check product prices. If a selling price is missing, stop and ask Accounts to add it.",
          "Send the driver copy.",
          "Accounts can later review the invoice, record the Tally number, and print it.",
        ],
      },
      {
        type: "note",
        text: "Opening an invoice note shows one sales invoice note: every shop invoice for that driver and day, with HSN, GST rate, and each shop total once GST is set up. The Tally invoice number is recorded on the note. Each shop's tax invoice is still the one issued in Tally.",
      },
      { type: "open", to: "/invoices", label: "Open Invoice notes" },
    ],
  },
  {
    id: "otd-delivery",
    title: "Delivery runs and proof of delivery",
    section: "Order to Delivery",
    summary: "The driver acknowledges the copy, loads the vehicle, then records delivered, partial, or failed.",
    keywords: ["delivery runs", "pod", "proof of delivery", "failed delivery", "partial"],
    blocks: [
      {
        type: "steps",
        items: [
          "Driver opens Delivery runs or the dispatch record.",
          "Acknowledge the invoice copy.",
          "Confirm stock is onboarded on the vehicle.",
          "Start the run only after those two confirmations.",
          "At the shop, take the required geo-tagged photo and shop signature.",
          "For a full delivery, acknowledge delivery with the receiver name.",
          "For a partial delivery, record the delivered cases and the reason, then add the receiver name, geo-tagged photo, and shop signature.",
          "For a failed delivery, record the reason. Stock does not return to the crate until the godown posts the return.",
        ],
      },
      {
        type: "note",
        text: "Proof of delivery does not change inventory. A failed delivery does not restock the godown by itself.",
      },
      { type: "open", to: "/delivery-runs", label: "Open Delivery runs" },
    ],
  },
  {
    id: "damage-overview",
    title: "Damage Management — overview",
    section: "Damage Management",
    summary: "Record damaged cases against the correct source document. Damaged stock stays isolated until a later disposition.",
    keywords: ["damage", "quarantine", "verification queue", "branch 2"],
    blocks: [
      {
        type: "p",
        text: "Open Damage Management to see reports, the verification queue, and quarantine. Choose New report only when you are allowed to record damage.",
      },
      {
        type: "table",
        headers: ["Scenario on the form", "When to use it"],
        rows: [
          ["Refill supply", "Damaged cases found on a posted supplier or refill receipt."],
          ["Unloading", "Damage found while unloading a posted receipt."],
          ["Storage", "Damage found later in a godown crate."],
          ["Loading", "Damage found while packing, before dispatch is confirmed."],
          ["Transit", "Damage on a dispatch already assigned to the driver."],
          ["Shop return", "Shop, expired, or returned goods. Store Keeper later confirms physical custody."],
        ],
      },
      {
        type: "list",
        items: [
          "Receiving / Stock-In Damage covers refill supply and unloading.",
          "Warehouse Damage covers storage and shop return.",
          "Loading Damage and Transit Damage stay on their own reports.",
        ],
      },
      {
        type: "note",
        text: "If a banner says damage stock isolation is not ready, drafts may still be saved, but submit stays blocked until isolation is ready. Do not try to hide damaged cases by editing inventory.",
      },
      { type: "open", to: "/damage", label: "Open Damage Management" },
    ],
  },
  {
    id: "damage-create",
    title: "Create and submit a damage report",
    section: "Damage Management",
    summary: "Pick the scenario and source, enter cases, attach photos, then submit.",
    keywords: ["new report", "evidence", "submit damage", "photo"],
    blocks: [
      {
        type: "steps",
        items: [
          "Open Damage Management and tap New report.",
          "Choose the scenario that matches where the damage was found.",
          "Choose the source document: posted receipt, crate, packing allocation, dispatch, or shop.",
          "Add each damaged product and the whole-case quantity. Do not claim more cases than the source still allows.",
          "Choose a classification such as Leakage, Crushed, or Torn Packaging.",
          "Attach clear photos of the damage. JPEG, PNG, or WebP, up to the size shown on the form.",
          "Save the draft, review the submit summary, then submit.",
        ],
      },
      {
        type: "note",
        text: "Inbound damaged cases on a receipt were never posted as accepted stock. Storage, loading, and shop-return reports isolate stock when isolation is ready. Submit is what starts that isolation, not the draft.",
      },
      { type: "open", to: "/damage/new", label: "Open New report" },
    ],
  },
  {
    id: "damage-verify",
    title: "Verify, return, or reject a damage report",
    section: "Damage Management",
    summary: "The verifier checks photos, custody, and quantities, then verifies or sends the report back.",
    keywords: ["verify damage", "return for correction", "custody", "accounts inbound"],
    blocks: [
      {
        type: "steps",
        items: [
          "Open Verification queue from Damage Management.",
          "Open the submitted report. Read the scenario, source, cases, and photos.",
          "For shop return, wait until Store Keeper has confirmed physical custody if the screen still asks for it.",
          "If the report is correct, tap Verify.",
          "If the reporter must correct it, tap Return for correction and write the reason.",
          "Reject only when the report should not continue. A rejected report cannot be verified later.",
        ],
      },
      {
        type: "note",
        text: "Accounts inbound verification is for receiving damage. Warehouse verification is for godown damage. Use the queue that matches your role.",
      },
      { type: "open", to: "/damage/verification", label: "Open Verification queue" },
    ],
  },
  {
    id: "damage-disposition",
    title: "Quarantine, write-off, and exceptional disposal",
    section: "Damage Management",
    summary: "After verification, damaged cases stay out of saleable stock until write-off, supplier return, or destroy is posted.",
    keywords: ["quarantine", "write-off", "return to supplier", "destroy"],
    blocks: [
      {
        type: "steps",
        items: [
          "Open Quarantine inventory to see isolated damaged cases.",
          "On a verified report, post an ordinary write-off only when the screen allows it.",
          "For return to supplier or destroy, raise an exceptional request and wait for approval.",
          "After approval, post the exceptional disposition from the report.",
          "Read the lifecycle timeline on the report. A stage is complete only after the system has saved it.",
        ],
      },
      {
        type: "note",
        text: "Do not move quarantined cases back into a saleable crate with a normal transfer. Disposition is the controlled path.",
      },
      { type: "open", to: "/damage/quarantine", label: "Open Quarantine inventory" },
    ],
  },
  {
    id: "damage-shop-return",
    title: "Shop-return damage",
    section: "Damage Management",
    summary: "Salesperson reports the return. Store Keeper confirms the goods are physically in the godown.",
    keywords: ["shop return", "custody", "salesperson", "expired"],
    blocks: [
      {
        type: "steps",
        items: [
          "Salesperson opens Damage Management and taps New shop return damage.",
          "Choose the shop and the returned products and cases. No godown is chosen on create.",
          "Attach photos and submit.",
          "Store Keeper opens the report and taps Confirm custody when the goods are physically received.",
          "The verifier then checks the report in the verification queue.",
        ],
      },
      {
        type: "note",
        text: "Do not confirm custody until the cartons are actually in the godown. Photos of goods still at the shop are not enough.",
      },
    ],
  },
  {
    id: "receiving-overview",
    title: "Stock Receiving — overview",
    section: "Stock Receiving",
    summary: "Store Keeper records the delivery. Accounts verifies accepted cases. Stock appears only after Verify and post.",
    keywords: ["receiving", "receipt", "supplier", "branch 3"],
    blocks: [
      {
        type: "p",
        text: "Stock Receiving has two sections. Receiving verification is the Accounts inbox. Received order details is the full receipt list. Store Keepers usually start on Received order details and tap New receipt.",
      },
      {
        type: "table",
        headers: ["Status", "Meaning"],
        rows: [
          ["Draft", "Saved, not yet sent to Accounts. Proof and lots can still be edited."],
          ["Submitted", "Waiting for Accounts. Inventory has not changed."],
          ["Held / Rejected", "Accounts sent it back. Store Keeper corrects and submits again."],
          ["Posted", "Accepted cases are now in inventory."],
          ["Cancelled", "The receipt will not be posted."],
        ],
      },
      {
        type: "note",
        text: "Accepted cases = counted cases − damaged cases. Damaged cases on the receipt stay out of accepted stock. Record a damage report if those damaged cartons still need a damage workflow.",
      },
      { type: "open", to: "/receiving", label: "Open Stock receiving" },
    ],
  },
  {
    id: "receiving-record",
    title: "Record a supplier receipt",
    section: "Stock Receiving",
    summary: "Save the draft, attach proof, save lot cases, then submit for verification.",
    keywords: ["new receipt", "proof", "lots", "submit for verification"],
    blocks: [
      {
        type: "steps",
        items: [
          "Open Receiving and tap New receipt.",
          "Choose the godown, supplier, supplier document number, and received date.",
          "Add each product that belongs to that supplier. Enter document cases, counted cases, and damaged cases.",
          "Choose the destination crate for each line. Enter buying and selling prices when the form asks.",
          "Save the draft. Saving does not add stock.",
          "On the receipt page, attach at least one receiving proof photo.",
          "Save lot cases so they total the accepted cases. If a product has no expiry policy, classify it as expiry-controlled or non-expiring first.",
          "Tap Submit for verification.",
        ],
      },
      {
        type: "note",
        text: "You cannot submit without a finalized proof photo. You also cannot submit until lot cases match accepted cases when lot tracking is on.",
      },
      { type: "open", to: "/receiving/new", label: "Open New receipt" },
    ],
  },
  {
    id: "receiving-verify",
    title: "Accounts receipt verification",
    section: "Stock Receiving",
    summary: "Accounts checks proof, counts, and lots, then posts accepted cases or rejects the receipt.",
    keywords: ["verify and post", "reject receipt", "accounts receiving"],
    blocks: [
      {
        type: "steps",
        items: [
          "Open Receiving and stay on Receiving verification.",
          "Open a submitted receipt. Check supplier, document number, counts, damaged cases, proof photos, and lot cases.",
          "If everything matches, tap Verify and post. This permanently adds accepted carton cases to inventory.",
          "If something is wrong, tap Reject, write the reason, and send it back.",
          "The Store Keeper who entered the receipt cannot verify it. A second person must post it.",
        ],
      },
      {
        type: "note",
        text: "If lot cases are missing, reject the receipt so the Store Keeper can correct it. Do not post an incomplete receipt.",
      },
    ],
  },
  {
    id: "dsv-overview",
    title: "Daily Stock Verification — overview",
    section: "Daily Stock Verification",
    summary: "Count selected crates against a frozen snapshot. Closing the check records the result. It does not change inventory.",
    keywords: ["daily count", "verification", "branch 4", "snapshot"],
    blocks: [
      {
        type: "p",
        text: "Daily count compares system cases with the physical count in each crate. The snapshot is frozen when the check starts, so later movements do not rewrite the expected quantity without being shown.",
      },
      {
        type: "list",
        items: [
          "Variance = physical cases − system cases. Zero is a match. Negative is short. Positive is excess.",
          "Any mismatch needs a recount before the line can be closed.",
          "Final confirmed cases are the first count when it matches, otherwise the recount.",
          "A Store Keeper never overwrites system cases.",
          "Closing records the check. A stock correction, if needed, is a separate adjustment.",
        ],
      },
      {
        type: "note",
        text: "Only one open verification can run in a godown. Close the current check before starting another.",
      },
      { type: "open", to: "/stock-verification", label: "Open Daily count" },
    ],
  },
  {
    id: "dsv-count",
    title: "Start, count, and submit a daily check",
    section: "Daily Stock Verification",
    summary: "Pick the godown, count crate by crate on the floor map, take one photo, then close the count or send it for review.",
    keywords: ["start count", "start verification", "floor map", "zone", "crate", "physical count", "recount", "send for review", "photo"],
    blocks: [
      {
        type: "steps",
        items: [
          "Open Daily count. Every godown shows its floor map and whether it was counted on that date.",
          "Tap Start count on the godown, check the floor map, then tap Start count. Empty crates are included but need no count.",
          "Tap a zone, then a crate. On a computer you can tap the crate on the map.",
          "Enter the physical cases for each product in the crate and tap Save count. Pieces are allowed only when they fill whole cases.",
          "If your figure differs from the system, the screen asks once more before it saves. A saved count cannot be edited, only recounted.",
          "If the count does not match, count again and tap Save recount. If it still differs, choose the reason and tap Save reason.",
          "When a crate is finished, the next crate with stock opens by itself.",
          "When every crate is counted, tap Take photo for the geo-tagged godown photo.",
          "Tap Close count, then Yes, if everything matches. If a difference remains, or you do not close counts, tap Send for review.",
        ],
      },
      {
        type: "note",
        text: "If you find a product that is in the crate but not on the snapshot, open that crate and tap Add a product that is not listed here.",
      },
      { type: "open", to: "/stock-verification/new", label: "Open Start verification" },
    ],
  },
  {
    id: "dsv-close",
    title: "Review, return, and close a daily check",
    section: "Daily Stock Verification",
    summary: "The reviewer returns bad lines or closes the check. A match is saved as matched. A remaining difference stays on the closed count.",
    keywords: ["close verification", "pending review", "return", "adjustment"],
    blocks: [
      {
        type: "steps",
        items: [
          "Open Daily count and open the count marked Waiting for review.",
          "Tap Show beside the differences. Read the count, the reason, and the photo, write what you found, then tap Accept difference.",
          "If a product must be counted again, open Return for a recount, tick it, write a remark, and return it to the Store Keeper.",
          "When the check is complete, tap Close count, then Yes. A matching count is saved as matched. A remaining difference, or a product found in a crate, is saved on the closed count.",
          "If a confirmed variance still needs a ledger correction, raise a stock adjustment from the closed check. Approval and posting are separate steps.",
        ],
      },
      {
        type: "table",
        headers: ["Example", "What to do"],
        rows: [
          ["System 50, count 50", "Close count, then Yes. The result is matched. No adjustment."],
          ["System 48, count 47, recount 48", "Recount resolved the difference. Close count, then Yes. The result is matched."],
          ["System 50, count 48, recount 48", "Close count, then Yes. The variance stays on the closed count. Adjustment may follow."],
          ["Photo or recount missing", "Do not close. Finish the blocker listed on the page."],
        ],
      },
      {
        type: "note",
        text: "Close count shows only to people who may verify stock. Everyone else sends the count for review.",
      },
    ],
  },
  {
    id: "stock-inventory",
    title: "Look up inventory and lots",
    section: "Stock",
    summary: "Inventory shows crate balances. Lot stock shows the same cases with lot identity. Neither screen is used to type a new quantity.",
    keywords: ["inventory", "lot stock", "history", "balance"],
    blocks: [
      {
        type: "steps",
        items: [
          "Open Inventory to see whole carton cases by crate.",
          "Open Lot stock when you need the lot behind those cases.",
          "Open History to read posted opening stock and crate transfers.",
          "Use search and filters. Do not try to edit a balance on these lists.",
        ],
      },
      {
        type: "note",
        text: "If a daily count or damage hold has isolated cases, those cases are not free to pick or transfer.",
      },
      { type: "open", to: "/inventory", label: "Open Inventory" },
      { type: "open", to: "/inventory/lots", label: "Open Lot stock" },
    ],
  },
  {
    id: "stock-transfers",
    title: "Transfer cases between crates",
    section: "Stock",
    summary: "Move whole cases from one crate to another crate in the same godown.",
    keywords: ["transfer", "crate", "opening stock"],
    blocks: [
      {
        type: "steps",
        items: [
          "Open Transfers.",
          "Choose the godown, source crate, destination crate, product, and whole cases.",
          "Confirm the transfer. Both crates update together.",
          "Use Opening stock only for the one-time opening quantity Admin posts into an active crate.",
        ],
      },
      {
        type: "note",
        text: "You cannot transfer more cases than the source crate has free. Reserved packing stock and isolated damage stock stay blocked.",
      },
      { type: "open", to: "/inventory/transfers", label: "Open Transfers" },
    ],
  },
]

export const helpSections: HelpSection[] = [
  "Getting started",
  "Order to Delivery",
  "Damage Management",
  "Stock Receiving",
  "Daily Stock Verification",
  "Stock",
].map((title) => ({
  id: title.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
  title,
  topics: helpTopics.filter((topic) => topic.section === title),
}))
