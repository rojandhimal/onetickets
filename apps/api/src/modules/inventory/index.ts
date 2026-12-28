export { InventoryModule } from './inventory.module.js';
export { HoldsService, type PaymentHold } from './holds.service.js';
export {
  BANK_CHECK_SECONDS,
  HOLD_DURATION_SECONDS,
  HOLD_RENEW_INTERVAL_SECONDS,
  MAX_HOLD_DURATION_SECONDS,
  PAYMENT_SETTLE_SECONDS,
  PAYMENT_WINDOW_SECONDS,
} from './inventory.config.js';
