import { useAccess } from "@/lib/access/use-access"
import {
  canOpenDamageCreate,
  damageExceptionalQueuePermissions,
  damageNavPermissions,
  damageQuarantinePermissions,
  damageVerificationPermissions,
  scenariosAvailableForPermissions,
} from "@/lib/damage/rules"

/** UX-only damage capability flags. Backend RPCs remain authoritative. */
export function useDamageAccess() {
  const access = useAccess()
  const can = access.can
  const canOpenDamage = damageNavPermissions.some((permission) =>
    can(permission),
  )
  const canRead =
    can("damage.read") ||
    can("damage.shop_return.record") ||
    can("damage.inbound.verify") ||
    can("operations.monitor")
  const canRecord = can("damage.record")
  const canShopReturnRecord = can("damage.shop_return.record")
  // Store Keeper damage.verify still gates custody, shop-return filing, and warehouse reads.
  const canVerify = can("damage.verify")
  // Accounts verifies every submitted damage scenario.
  const canVerifyInbound = can("damage.inbound.verify")
  // Stock-changing disposition is separate from inspection verify.
  const canDisposition = can("damage.disposition")
  const canDispose = can("damage.dispose")
  const canMonitor = can("operations.monitor")
  const canCreate = canOpenDamageCreate(can)
  const availableScenarios = scenariosAvailableForPermissions(can)
  const canTransitOnly =
    can("deliveries.execute") &&
    !canRead &&
    !canRecord &&
    !canShopReturnRecord &&
    !canVerify &&
    !canVerifyInbound
  const isAdminMonitor = canMonitor && !canVerify && !canVerifyInbound
  const showVerificationQueues = canVerifyInbound || canMonitor
  const showDispositionQueues = canDisposition || canMonitor
  const showExceptionalQueues = damageExceptionalQueuePermissions.some(
    (permission) => can(permission),
  )
  const canRequestExceptional = canDisposition
  const canApproveExceptional = canDispose
  const canExecuteExceptional = canDisposition
  const canViewExceptionalQueue = showExceptionalQueues
  const canViewQuarantine = damageQuarantinePermissions.some((permission) =>
    can(permission),
  )
  // GM custody only — salesperson shop-return grant must not confirm custody.
  const canConfirmCustody = canRecord && canVerify
  const canTransferQuarantine = canDisposition
  const canViewVerification = damageVerificationPermissions.some((permission) =>
    can(permission),
  )
  /** Salesperson DMG-06 surface: shop-return only, no warehouse queues. */
  const isShopReturnReporterOnly =
    canShopReturnRecord && !canRecord && !canVerify
  /** Accounts verification surface: every submitted scenario, no warehouse recording. */
  const isInboundVerifierOnly =
    canVerifyInbound && !canRecord && !canVerify && !canShopReturnRecord

  return {
    loading: access.loading,
    roles: access.roles,
    can,
    canOpenDamage,
    canCreate,
    availableScenarios,
    canRead,
    canRecord,
    canShopReturnRecord,
    canVerify,
    canVerifyInbound,
    canDisposition,
    canDispose,
    canMonitor,
    canTransitOnly,
    isAdminMonitor,
    isShopReturnReporterOnly,
    isInboundVerifierOnly,
    showVerificationQueues,
    showDispositionQueues,
    showExceptionalQueues,
    canRequestExceptional,
    canApproveExceptional,
    canExecuteExceptional,
    canViewExceptionalQueue,
    canViewQuarantine,
    canConfirmCustody,
    canTransferQuarantine,
    canViewVerification,
  }
}
