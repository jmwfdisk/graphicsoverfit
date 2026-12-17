// api/src/toss.js — 토스페이먼츠 API 호출과 상태 변환, 취소.

import { nowIso } from "./util.js";
import { onOrderClosed } from "./members.js";

const TOSS_API = "https://api.tosspayments.com/v1";

export async function tossFetch(env, path, body) {
  const headers = { Authorization: "Basic " + btoa(env.TOSS_SECRET_KEY + ":"), "Content-Type": "application/json" };
  // 테스트 환경 에러 재현: .dev.vars 에 TOSS_TEST_CODE=REJECT_CARD_PAYMENT 등 (테스트 키에서만 동작, 라이브 키는 무시됨)
  if (env.TOSS_TEST_CODE && String(env.TOSS_SECRET_KEY || "").startsWith("test_")) headers["TossPayments-Test-Code"] = env.TOSS_TEST_CODE;
  const res = await fetch(TOSS_API + path, {
    method: body ? "POST" : "GET",
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

// 토스 결제 상태 → 주문 상태. current 는 지금 주문 상태.
// 발송 완료(SHIPPED)는 토스가 모르는 상태이므로 결제가 살아 있는 동안 유지하고, 부분 취소는 주문을 닫지 않는다.
export function statusFromToss(p, current) {
  if (p.status === "DONE" || p.status === "PARTIAL_CANCELED") return current === "SHIPPED" ? "SHIPPED" : "PAID";
  if (p.status === "WAITING_FOR_DEPOSIT") return "WAITING_DEPOSIT";
  if (p.status === "CANCELED") return "CANCELED";
  if (p.status === "ABORTED" || p.status === "EXPIRED") return "FAILED";
  return current || "READY";
}

export function canceledAmount(paymentJson) {
  try {
    const p = typeof paymentJson === "string" ? JSON.parse(paymentJson) : (paymentJson || {});
    return (p.cancels || []).reduce((s, c) => s + (c.cancelAmount || 0), 0);
  } catch (e) { return 0; }
}

/**
 * 주문을 전액 또는 일부 취소한다 (토스로 환불 요청).
 * @returns {{ok:true, status, canceledAmount, balanceAmount} | {ok:false, error, message?, http}}
 */
export async function cancelOrder(env, order, { amount, reason, refundAccount } = {}) {
  if (!order.payment_key) return { ok: false, error: "NO_PAYMENT", http: 409 };
  if (!["PAID", "WAITING_DEPOSIT", "SHIPPED"].includes(order.status)) return { ok: false, error: "NOT_CANCELABLE", http: 409 };

  const already = canceledAmount(order.payment_json);
  const payload = { cancelReason: String(reason || "관리자 취소").slice(0, 200) };
  if (amount != null) {
    const ca = Number(amount);
    if (!Number.isInteger(ca) || ca <= 0 || ca > order.amount - already) return { ok: false, error: "BAD_CANCEL_AMOUNT", http: 400 };
    if (ca < order.amount - already) payload.cancelAmount = ca;
  }
  if (refundAccount && refundAccount.bank && refundAccount.accountNumber && refundAccount.holderName) {
    payload.refundReceiveAccount = {
      bank: String(refundAccount.bank).slice(0, 20), accountNumber: String(refundAccount.accountNumber).replace(/\D/g, "").slice(0, 30),
      holderName: String(refundAccount.holderName).slice(0, 30),
    };
  }

  const t = await tossFetch(env, `/payments/${encodeURIComponent(order.payment_key)}/cancel`, payload);
  if (!t.ok) return { ok: false, error: t.data.code || "TOSS_CANCEL_FAILED", message: t.data.message || "", http: 502 };

  const p = t.data;
  const status = statusFromToss(p, order.status);
  await env.DB.prepare(`UPDATE orders SET status = ?, payment_json = ?, updated_at = ? WHERE order_id = ?`)
    .bind(status, JSON.stringify(p), nowIso(), order.order_id).run();
  if (status === "CANCELED") await onOrderClosed(env, order);   // 회원 주문 : 쓴 쿠폰·적립금 반환, 구매 적립 회수
  return { ok: true, status, canceledAmount: canceledAmount(p), balanceAmount: p.balanceAmount };
}
