/**
 * Legacy /alm/leave-approvals URL — redirect into the combined Leave & Applications module.
 */
import { Navigate } from "react-router"

export function LeaveApprovalsPage() {
  return <Navigate to="/alm/leave?tab=approvals" replace />
}
