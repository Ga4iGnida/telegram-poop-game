export interface PaymentProduct {
  sku: string;
  title: string;
  description: string;
  stars: number;
  tugriki: number;
}

// Prices are intentionally server-side. The client only sends a SKU.
export const PAYMENT_PRODUCTS: Record<string, PaymentProduct> = {
  tugriki_1500: {
    sku: "tugriki_1500",
    title: "1 500 Тугриков",
    description: "Пакет внутриигровой валюты для карт и кейсов.",
    stars: 30,
    tugriki: 1500,
  },
  tugriki_5000: {
    sku: "tugriki_5000",
    title: "5 000 Тугриков",
    description: "Большой пакет внутриигровой валюты.",
    stars: 80,
    tugriki: 5000,
  },
  tugriki_12000: {
    sku: "tugriki_12000",
    title: "12 000 Тугриков",
    description: "Максимальный пакет внутриигровой валюты.",
    stars: 180,
    tugriki: 12000,
  },
};

export function paymentProduct(sku: string): PaymentProduct | null {
  return Object.hasOwn(PAYMENT_PRODUCTS, sku) ? PAYMENT_PRODUCTS[sku] : null;
}
