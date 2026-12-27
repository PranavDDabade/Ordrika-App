export const PLATFORM_ADMIN_ROOM = 'platform:admin';
export const PLATFORM_SUPPORT_ROOM = 'platform:support';

export function getKitchenRoom(cafeId) {
  return `cafe:${String(cafeId)}:kitchen`;
}

export function getWaiterRoom(cafeId) {
  return `cafe:${String(cafeId)}:waiter`;
}

/** One waiter's own room: events for the tables assigned to them. */
export function getWaiterUserRoom(cafeId, userId) {
  return `cafe:${String(cafeId)}:waiter:${String(userId)}`;
}

export function getAdminRoom(cafeId) {
  return `cafe:${String(cafeId)}:admin`;
}

/** All staff of a cafe, even without a running subscription: only subscription changes are sent here. */
export function getSubscriptionRoom(cafeId) {
  return `cafe:${String(cafeId)}:subscription`;
}

/** Every open screen of one staff member, used to sign them out everywhere. */
export function getStaffUserRoom(userId) {
  return `staff:user:${String(userId)}`;
}

/** The screens of one sign-in. */
export function getStaffSessionRoom(sessionId) {
  return `staff:session:${String(sessionId)}`;
}

export function getCustomerMenuRoom(cafeId) {
  return `cafe:${String(cafeId)}:menu`;
}

export function getOrderRoom(cafeId, orderNumber) {
  return `order:${String(cafeId)}:${String(orderNumber)}`;
}

export function getTableRoom(cafeId, tableNumber) {
  return `table:${String(cafeId)}:${String(tableNumber)}`;
}

/** Every phone that joined one table session (guest-safe summaries only). */
export function getTableSessionRoom(cafeId, sessionId) {
  return `tablesession:${String(cafeId)}:${String(sessionId)}`;
}

/** One guest's phones in a session (a guest may have the menu open in two tabs). */
export function getParticipantRoom(cafeId, sessionId, participantId) {
  return `participant:${String(cafeId)}:${String(sessionId)}:${String(participantId)}`;
}

/** Every phone sharing one independent billing party inside a table session. */
export function getBillingPartyRoom(cafeId, sessionId, billingPartyId) {
  return `billingparty:${String(cafeId)}:${String(sessionId)}:${String(billingPartyId)}`;
}

/**
 * Computes strictly server-authorized rooms for a verified staff/platform principal.
 */
export function getAuthorizedStaffRooms(principal) {
  if (!principal || principal.kind !== 'staff') return [];

  if (principal.role === 'super_admin') {
    return [PLATFORM_ADMIN_ROOM];
  }
  if (principal.role === 'support_admin') {
    return [PLATFORM_SUPPORT_ROOM];
  }

  if (!principal.cafeId) return [];

  switch (principal.role) {
    case 'kitchen':
      return [getKitchenRoom(principal.cafeId)];
    case 'waiter':
      return [
        getWaiterRoom(principal.cafeId),
        ...(principal.userId ? [getWaiterUserRoom(principal.cafeId, principal.userId)] : []),
      ];
    case 'owner':
    case 'manager':
      return [getAdminRoom(principal.cafeId)];
    default:
      return [];
  }
}
