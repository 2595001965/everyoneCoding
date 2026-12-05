export interface InventoryItem {
  sku: string;
  available: number;
  held: number;
}

export interface InventoryRepository {
  reserve(sku: string, qty: number): boolean;
  confirm(sku: string, qty: number): void;
  release(sku: string, qty: number): void;
  lookup(sku: string): InventoryItem | undefined;
}

export function createInventory(
  seed: readonly InventoryItem[] = [{ sku: 'SKU-A', available: 2, held: 0 }],
): InventoryRepository {
  const items = new Map(seed.map(item => [item.sku, { ...item }]));

  function requireReservation(sku: string, qty: number): InventoryItem {
    const item = items.get(sku);
    if (!item || item.held < qty) throw new Error('库存预留不足');
    return item;
  }

  return {
    reserve(sku, qty) {
      const item = items.get(sku);
      if (!item || item.available < qty) return false;
      item.available -= qty;
      item.held += qty;
      return true;
    },
    confirm(sku, qty) {
      requireReservation(sku, qty).held -= qty;
    },
    release(sku, qty) {
      const item = requireReservation(sku, qty);
      item.held -= qty;
      item.available += qty;
    },
    lookup(sku) {
      const item = items.get(sku);
      return item && { ...item };
    },
  };
}

export function reserveStock(inventory: InventoryRepository, sku: string, qty: number): boolean {
  return inventory.reserve(sku, qty);
}

export function confirmStock(inventory: InventoryRepository, sku: string, qty: number): void {
  inventory.confirm(sku, qty);
}

export function releaseStock(inventory: InventoryRepository, sku: string, qty: number): void {
  inventory.release(sku, qty);
}

export function lookupInventory(inventory: InventoryRepository, sku: string): InventoryItem | undefined {
  return inventory.lookup(sku);
}
