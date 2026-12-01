import { Request, Response } from "express";
import { MoneyService } from "../../application/services/moneyService";
import { PayoutService } from "../../application/services/payoutService";
import { FixpointsService } from "../../application/services/fixpointsService";
import { ReferralService } from "../../application/services/referralService";

const me = (req: Request): string => (req as any).currentUser.id;
const num = (v: any, fallback: number) => (v === undefined ? fallback : Number(v));

// Earnings / Fixserv wallet / SafePay / withdraw / send / fixpoints screens.
// Every handler acts on the logged-in user only (no :userId in the URL).
export class MoneyController {
  // ---------- Earnings screen ----------
  static async summary(req: Request, res: Response) {
    res.json({ success: true, data: await MoneyService.getSummary(me(req)) });
  }

  static async safePay(req: Request, res: Response) {
    res.json({ success: true, data: await MoneyService.getSafePay(me(req)) });
  }

  static async transactions(req: Request, res: Response) {
    const data = await MoneyService.getTransactions(me(req), {
      account: req.query.account as string | undefined,
      page: num(req.query.page, 1),
      limit: num(req.query.limit, 20),
    });
    res.json({ success: true, data });
  }

  static async earningsToWallet(req: Request, res: Response) {
    res.json({ success: true, data: await MoneyService.moveEarningsToWallet(me(req), req.body.amount) });
  }

  // ---------- payout accounts ----------
  static async banks(_req: Request, res: Response) {
    res.json({ success: true, data: await PayoutService.getBanks() });
  }

  static async resolveAccount(req: Request, res: Response) {
    const { bankCode, accountNumber } = req.body;
    res.json({ success: true, data: await PayoutService.resolveAccount(me(req), bankCode, accountNumber) });
  }

  static async listAccounts(req: Request, res: Response) {
    res.json({ success: true, data: await PayoutService.listAccounts(me(req)) });
  }

  static async addAccount(req: Request, res: Response) {
    const { bankCode, accountNumber, makeDefault } = req.body;
    res.status(201).json({
      success: true,
      data: await PayoutService.addAccount(me(req), { bankCode, accountNumber, makeDefault }),
    });
  }

  static async setDefaultAccount(req: Request, res: Response) {
    res.json({ success: true, data: await PayoutService.setDefault(me(req), req.params.id) });
  }

  static async removeAccount(req: Request, res: Response) {
    res.json({ success: true, data: await PayoutService.removeAccount(me(req), req.params.id) });
  }

  static async getPayoutSettings(req: Request, res: Response) {
    res.json({ success: true, data: await PayoutService.getSettings(me(req)) });
  }

  static async updatePayoutSettings(req: Request, res: Response) {
    res.json({ success: true, data: await PayoutService.updateSettings(me(req), req.body.autoWithdraw) });
  }

  // ---------- withdraw to bank ----------
  static async withdraw(req: Request, res: Response) {
    const { amount, payoutAccountId } = req.body;
    res.json({ success: true, data: await PayoutService.withdraw(me(req), { amount, payoutAccountId }) });
  }

  static async withdrawals(req: Request, res: Response) {
    res.json({
      success: true,
      data: await PayoutService.listWithdrawals(me(req), num(req.query.page, 1), Math.min(100, num(req.query.limit, 20))),
    });
  }

  // ---------- send to a person ----------
  static async searchRecipients(req: Request, res: Response) {
    res.json({ success: true, data: await MoneyService.searchRecipients(me(req), String(req.query.q ?? "")) });
  }

  static async recentRecipients(req: Request, res: Response) {
    res.json({ success: true, data: await MoneyService.recentRecipients(me(req)) });
  }

  static async send(req: Request, res: Response) {
    const { recipientId, amount, from, note, clientReference } = req.body;
    res.json({
      success: true,
      data: await MoneyService.sendToPerson(me(req), { recipientId, amount, from, note, clientReference }),
    });
  }

  // ---------- Fixpoints & Referrals ----------
  static async fixpointsOverview(req: Request, res: Response) {
    const user = (req as any).currentUser;
    res.json({ success: true, data: await FixpointsService.getOverview(user.id, user.fullName) });
  }

  static async fixpointsHistory(req: Request, res: Response) {
    res.json({
      success: true,
      data: await ReferralService.getTransactionHistory(me(req), num(req.query.page, 1), Math.min(100, num(req.query.limit, 20))),
    });
  }

  // body: { points?: 500 | 1000 | ... }  (omit = redeem everything redeemable)
  static async redeem(req: Request, res: Response) {
    const points = req.body?.points === undefined ? undefined : Number(req.body.points);
    const data = await ReferralService.redeemFixpoints(me(req), points);
    res.json({
      success: true,
      message: `${data.pointsRedeemed.toLocaleString()} Fixpoints redeemed — ₦${data.nairaAmount.toLocaleString()} added to your Fixserv wallet`,
      data,
    });
  }

  static async referred(req: Request, res: Response) {
    const status = String(req.query.status ?? "ALL").toUpperCase();
    res.json({
      success: true,
      data: await FixpointsService.listReferred(me(req), status, num(req.query.page, 1), Math.min(100, num(req.query.limit, 20))),
    });
  }

  static async recordInvite(req: Request, res: Response) {
    res.json({ success: true, data: await FixpointsService.recordInvite(me(req)) });
  }

  static async leaderboard(req: Request, res: Response) {
    res.json({
      success: true,
      data: await FixpointsService.leaderboard(req.query.month as string | undefined, me(req)),
    });
  }
}
