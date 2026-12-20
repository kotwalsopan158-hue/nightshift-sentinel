import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const orders = [];

function placeOrder(item) {
  // Minor code smell: using global array without encapsulation
  orders.push({ item, timestamp: Date.now() });
  console.log(`Order placed: ${item}`);
}

function getOrders() {
  return orders.slice();
}

export { placeOrder, getOrders };
