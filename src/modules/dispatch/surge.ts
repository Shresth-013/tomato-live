const NORMAL_KM = 5;
const SURGE_KM = 8;
const SURGE_WAITING_ORDERS = 10;

// with many orders waiting, search further so more riders are candidates
export function radiusKm(waitingOrders: number) {
  return waitingOrders > SURGE_WAITING_ORDERS ? SURGE_KM : NORMAL_KM;
}