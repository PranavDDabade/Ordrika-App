import {
  getAdminGroupBill,
  getStaffBillingPartyBill,
  getStaffTableSession,
  markBillingPartyPaid,
  setTableSessionClosing,
  staffCloseTableSession,
} from '../services/tableSessionService.js';

/** Staff table-session actions, shared by the waiter and admin routes (each applies its roles). */
function sessionAction(run) {
  return async (req, res, next) => {
    try {
      const data = await run({
        tableId: req.params.tableId,
        partyId: req.params.partyId,
        cafeId: req.cafeId,
        cafeName: req.cafe?.name,
        user: req.user,
        body: req.body,
      });
      return res.status(200).json({ ok: true, data });
    } catch (err) {
      return next(err);
    }
  };
}

export const getTableSession = sessionAction(getStaffTableSession);
export const getBillingPartyBill = sessionAction(getStaffBillingPartyBill);
export const getGroupBill = sessionAction(getAdminGroupBill);
export const postMarkPartyPaid = sessionAction(markBillingPartyPaid);
export const postCloseTableSession = sessionAction(staffCloseTableSession);
export const postTableSessionClosing = sessionAction(setTableSessionClosing);
