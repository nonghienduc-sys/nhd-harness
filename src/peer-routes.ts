// 0.48.0: hai cửa cho máy kia của cùng người dùng hỏi vào. Mỗi câu ký bằng khóa chung; sai hay chưa ghép thì 404, như mọi đường dẫn không có.
import express, { type Express, type NextFunction, type Request, type Response } from "express";
import { runWithTabOwner, tabOwnerLabel } from "./tab-ownership.js";
import { MAX_SENT, type ScreenOrder, type UserScreen } from "./user-screen.js";
import type { UserSeat } from "./user-seat.js";

type Options = { seat: UserSeat; screen: UserScreen; /** Vì sao lúc này không được mở gì, hay null. */ closed: () => string | null; audit?: (what: string, detail: Record<string, unknown>) => void };

export function mountPeerRoutes(app: Express, { seat, screen, closed, audit }: Options): void {
  const { link } = seat;
  app.get("/peer/presence", async (request, response) => {
    const nonce = link.admit(request, response);
    if (nonce) link.answer(response, nonce, await seat.presence());
  });
  // Chữ ký được xét trước khi đọc phần thân: người lạ không gửi được tệp 25 MB vào đây.
  app.post("/peer/show", (request, response, next) => {
    const nonce = link.admit(request, response);
    if (nonce) { response.locals.nonce = nonce; next(); }
  }, express.raw({ type: () => true, limit: MAX_SENT + 1_024, inflate: false }), async (request: Request, response: Response) => {
    const reply = (value: unknown) => link.answer(response, response.locals.nonce, value), why = closed();
    if (!link.intact(request)) return reply({ ok: false, error: "tệp tới nơi không nguyên vẹn" });
    if (why) return reply({ ok: false, error: why });
    let order: ScreenOrder;
    try { order = JSON.parse(Buffer.from(String(request.query.m ?? ""), "base64url").toString("utf8")); } catch { return reply({ ok: false, error: "yêu cầu đọc không được" }); }
    const done = await runWithTabOwner(tabOwnerLabel(undefined, typeof order.task === "string" ? order.task : undefined), () => screen.receive(order, Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0)));
    audit?.(done.ok ? "shown" : "failed", { kind: order.url ? "page" : "file" });
    reply(done);
  });
  // Hỏng kiểu gì thì người ngoài cũng chỉ thấy 404: trang lỗi mặc định của Express in cả đường dẫn tệp trên máy.
  app.use("/peer", (_error: unknown, _request: Request, response: Response, next: NextFunction) => response.headersSent ? next(_error) : void response.status(404).end());
}
