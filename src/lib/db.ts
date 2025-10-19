import type { D1Database } from '@cloudflare/workers-types';
import type {
  Product,
  ProductWithImages,
  ProductImage,
  ProductVariant,
  Order,
  OrderItem,
  CartItem,
  CartItemWithProduct,
  Review,
  DiscountCode,
  ShippingZone,
  ProductFilters
} from '../types/schema';

// ============================================
// PRODUCTS
// ============================================

export async function getProducts(
  db: D1Database,
  filters?: ProductFilters
): Promise<ProductWithImages[]> {
  let query = `
    SELECT * FROM products 
    WHERE status = 'active'
  `;
  const params: any[] = [];

  if (filters?.collection) {
    query += ` AND collection = ?`;
    params.push(filters.collection);
  }

  if (filters?.min_price) {
    query += ` AND price >= ?`;
    params.push(filters.min_price);
  }

  if (filters?.max_price) {
    query += ` AND price <= ?`;
    params.push(filters.max_price);
  }

  if (filters?.is_featured) {
    query += ` AND is_featured = 1`;
  }

  if (filters?.is_bestseller) {
    query += ` AND is_bestseller = 1`;
  }

  if (filters?.is_new_arrival) {
    query += ` AND is_new_arrival = 1`;
  }

  if (filters?.search) {
    query += ` AND (name LIKE ? OR description LIKE ?)`;
    const searchTerm = `%${filters.search}%`;
    params.push(searchTerm, searchTerm);
  }

  query += ` ORDER BY created_at DESC`;

  const { results } = await db.prepare(query).bind(...params).all<Product>();

  // Fetch images and variants for each product
  const productsWithDetails = await Promise.all(
    results.map(async (product) => {
      const images = await getProductImages(db, product.id);
      const variants = await getProductVariants(db, product.id);
      return {
        ...product,
        images,
        variants
      };
    })
  );

  return productsWithDetails;
}

export async function getProductBySlug(
  db: D1Database,
  slug: string
): Promise<ProductWithImages | null> {
  const product = await db
    .prepare('SELECT * FROM products WHERE slug = ? AND status = "active"')
    .bind(slug)
    .first<Product>();

  if (!product) return null;

  const images = await getProductImages(db, product.id);
  const variants = await getProductVariants(db, product.id);

  return {
    ...product,
    images,
    variants
  };
}

export async function getProductById(
  db: D1Database,
  id: number
): Promise<ProductWithImages | null> {
  const product = await db
    .prepare('SELECT * FROM products WHERE id = ?')
    .bind(id)
    .first<Product>();

  if (!product) return null;

  const images = await getProductImages(db, product.id);
  const variants = await getProductVariants(db, product.id);

  return {
    ...product,
    images,
    variants
  };
}

async function getProductImages(
  db: D1Database,
  productId: number
): Promise<ProductImage[]> {
  const { results } = await db
    .prepare('SELECT * FROM product_images WHERE product_id = ? ORDER BY sort_order, is_primary DESC')
    .bind(productId)
    .all<ProductImage>();

  return results;
}

async function getProductVariants(
  db: D1Database,
  productId: number
): Promise<ProductVariant[]> {
  const { results } = await db
    .prepare('SELECT * FROM product_variants WHERE product_id = ?')
    .bind(productId)
    .all<ProductVariant>();

  return results;
}

// ============================================
// CART
// ============================================

export async function getCart(
  db: D1Database,
  sessionId: string
): Promise<CartItemWithProduct[]> {
  const { results } = await db
    .prepare('SELECT * FROM cart WHERE session_id = ?')
    .bind(sessionId)
    .all<CartItem>();

  const cartWithProducts = await Promise.all(
    results.map(async (item) => {
      const product = await getProductById(db, item.product_id);
      const variant = item.variant_id
        ? await db.prepare('SELECT * FROM product_variants WHERE id = ?').bind(item.variant_id).first<ProductVariant>()
        : undefined;

      return {
        ...item,
        product: product!,
        variant
      };
    })
  );

  return cartWithProducts;
}

export async function addToCart(
  db: D1Database,
  sessionId: string,
  productId: number,
  variantId: number | undefined,
  quantity: number
): Promise<void> {
  // Check if item already exists
  const existing = await db
    .prepare('SELECT * FROM cart WHERE session_id = ? AND product_id = ? AND variant_id IS ?')
    .bind(sessionId, productId, variantId || null)
    .first<CartItem>();

  if (existing) {
    // Update quantity
    await db
      .prepare('UPDATE cart SET quantity = quantity + ?, updated_at = datetime("now") WHERE id = ?')
      .bind(quantity, existing.id)
      .run();
  } else {
    // Insert new item
    await db
      .prepare('INSERT INTO cart (session_id, product_id, variant_id, quantity) VALUES (?, ?, ?, ?)')
      .bind(sessionId, productId, variantId || null, quantity)
      .run();
  }
}

export async function updateCartItem(
  db: D1Database,
  cartItemId: number,
  quantity: number
): Promise<void> {
  if (quantity <= 0) {
    await db.prepare('DELETE FROM cart WHERE id = ?').bind(cartItemId).run();
  } else {
    await db
      .prepare('UPDATE cart SET quantity = ?, updated_at = datetime("now") WHERE id = ?')
      .bind(quantity, cartItemId)
      .run();
  }
}

export async function removeFromCart(
  db: D1Database,
  cartItemId: number
): Promise<void> {
  await db.prepare('DELETE FROM cart WHERE id = ?').bind(cartItemId).run();
}

export async function clearCart(db: D1Database, sessionId: string): Promise<void> {
  await db.prepare('DELETE FROM cart WHERE session_id = ?').bind(sessionId).run();
}

// ============================================
// ORDERS
// ============================================

export async function createOrder(
  db: D1Database,
  orderData: {
    order_number: string;
    guest_email: string;
    items: { product_id: number; variant_id?: number; quantity: number }[];
    shipping_address: any;
    billing_address: any;
    subtotal: number;
    shipping_cost: number;
    tax: number;
    discount: number;
    total: number;
    currency: string;
  }
): Promise<number> {
  const result = await db
    .prepare(`
      INSERT INTO orders (
        order_number, guest_email, status, payment_status,
        subtotal, shipping_cost, tax, discount, total, currency,
        shipping_address_json, billing_address_json
      ) VALUES (?, ?, 'pending', 'pending', ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .bind(
      orderData.order_number,
      orderData.guest_email,
      orderData.subtotal,
      orderData.shipping_cost,
      orderData.tax,
      orderData.discount,
      orderData.total,
      orderData.currency,
      JSON.stringify(orderData.shipping_address),
      JSON.stringify(orderData.billing_address)
    )
    .run();

  const orderId = result.meta.last_row_id as number;

  // Insert order items
  for (const item of orderData.items) {
    const product = await getProductById(db, item.product_id);
    if (!product) continue;

    const variant = item.variant_id
      ? await db.prepare('SELECT * FROM product_variants WHERE id = ?').bind(item.variant_id).first<ProductVariant>()
      : undefined;

    await db
      .prepare(`
        INSERT INTO order_items (
          order_id, product_id, variant_id, product_name, product_sku,
          size, quantity, unit_price, total_price
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .bind(
        orderId,
        product.id,
        item.variant_id || null,
        product.name,
        product.sku,
        variant?.size || null,
        item.quantity,
        product.price,
        product.price * item.quantity
      )
      .run();
  }

  return orderId;
}

export async function getOrder(db: D1Database, orderId: number): Promise<Order | null> {
  const order = await db
    .prepare('SELECT * FROM orders WHERE id = ?')
    .bind(orderId)
    .first<Order>();

  return order;
}

export async function getOrderByNumber(db: D1Database, orderNumber: string): Promise<Order | null> {
  const order = await db
    .prepare('SELECT * FROM orders WHERE order_number = ?')
    .bind(orderNumber)
    .first<Order>();

  return order;
}

export async function getOrderItems(db: D1Database, orderId: number): Promise<OrderItem[]> {
  const { results } = await db
    .prepare('SELECT * FROM order_items WHERE order_id = ?')
    .bind(orderId)
    .all<OrderItem>();

  return results;
}

export async function updateOrderPaymentStatus(
  db: D1Database,
  orderId: number,
  paymentStatus: string,
  paymentIntentId?: string
): Promise<void> {
  await db
    .prepare(`
      UPDATE orders 
      SET payment_status = ?, payment_intent_id = ?, 
          status = CASE WHEN ? = 'paid' THEN 'processing' ELSE status END,
          updated_at = datetime("now")
      WHERE id = ?
    `)
    .bind(paymentStatus, paymentIntentId || null, paymentStatus, orderId)
    .run();
}

// ============================================
// REVIEWS
// ============================================

export async function getProductReviews(
  db: D1Database,
  productId: number
): Promise<Review[]> {
  const { results } = await db
    .prepare('SELECT * FROM reviews WHERE product_id = ? AND is_approved = 1 ORDER BY created_at DESC')
    .bind(productId)
    .all<Review>();

  return results;
}

export async function createReview(
  db: D1Database,
  reviewData: {
    product_id: number;
    rating: number;
    title?: string;
    comment?: string;
    reviewer_name: string;
    reviewer_email: string;
  }
): Promise<void> {
  await db
    .prepare(`
      INSERT INTO reviews (
        product_id, rating, title, comment, reviewer_name, reviewer_email
      ) VALUES (?, ?, ?, ?, ?, ?)
    `)
    .bind(
      reviewData.product_id,
      reviewData.rating,
      reviewData.title || null,
      reviewData.comment || null,
      reviewData.reviewer_name,
      reviewData.reviewer_email
    )
    .run();
}

// ============================================
// DISCOUNT CODES
// ============================================

export async function validateDiscountCode(
  db: D1Database,
  code: string,
  orderAmount: number
): Promise<DiscountCode | null> {
  const discount = await db
    .prepare(`
      SELECT * FROM discount_codes 
      WHERE code = ? 
        AND is_active = 1
        AND min_order_amount <= ?
        AND (max_uses IS NULL OR current_uses < max_uses)
        AND (valid_from IS NULL OR valid_from <= datetime('now'))
        AND (valid_until IS NULL OR valid_until >= datetime('now'))
    `)
    .bind(code, orderAmount)
    .first<DiscountCode>();

  return discount;
}

export async function applyDiscountCode(db: D1Database, discountId: number): Promise<void> {
  await db
    .prepare('UPDATE discount_codes SET current_uses = current_uses + 1 WHERE id = ?')
    .bind(discountId)
    .run();
}

// ============================================
// SHIPPING
// ============================================

export async function getShippingZoneByCountry(
  db: D1Database,
  country: string
): Promise<ShippingZone | null> {
  const { results } = await db
    .prepare('SELECT * FROM shipping_zones WHERE is_active = 1')
    .all<ShippingZone>();

  for (const zone of results) {
    const countries = JSON.parse(zone.countries);
    if (countries.includes(country)) {
      return zone;
    }
  }

  return null;
}

export function calculateShipping(
  zone: ShippingZone,
  cartTotal: number,
  weight: number = 0.5
): number {
  if (cartTotal >= zone.free_shipping_threshold) {
    return 0;
  }
  return zone.base_rate + (zone.per_kg_rate * weight);
}
