// Create a MyFatoorah hosted payment page (v3) request for an order.
// Returns a PaymentURL the frontend redirects the customer to.
// The logic lives in handler.ts, separate from Deno.serve, so it can be tested.
import { handleCreatePayment } from "./handler.ts";

Deno.serve((req) => handleCreatePayment(req));
