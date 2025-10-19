// IRIS & CO. TypeScript Schema Definitions

export interface Product {
  id: number;
  sku: string;
  name: string;
  slug: string;
  description: string;
  long_description?: string;
  price: number;
  compare_at_price?: number;
  currency: string;
  collection: 'festival-fusion' | 'resort-elegance' | 'urban-chic';
  category: string;
  fabric?: string;
  care_instructions?: string;
  adjustable: boolean;
  belt_included: boolean;
  stock_quantity: number;
  low_stock_threshold: number;
  is_featured: boolean;
  is_bestseller: boolean;
  is_new_arrival: boolean;
  status: 'active' | 'draft' | 'archived';
  seo_title?: string;
  seo_description?: string;
  seo_keywords?: string;
  created_at: string;
  updated_at: string;
}

export interface ProductImage {
  id: number;
  product_id: number;
  url: string;
  alt_text?: string;
  is_primary: boolean;
  sort_order: number;
  created_at: string;
}

export interface ProductVariant {
  id: number;
  product_id: number;
  size: string;
  stock_quantity: number;
  sku_suffix?: string;
  is_available: boolean;
  created_at: string;
}

export interface ProductWithImages extends Product {
  images: ProductImage[];
  variants: ProductVariant[];
}

export interface User {
  id: number;
  email: string;
  password_hash?: string;
  first_name?: string;
  last_name?: string;
  phone?: string;
  role: 'customer' | 'admin';
  email_verified: boolean;
  marketing_consent: boolean;
  created_at: string;
  updated_at: string;
}

export interface Address {
  id: number;
  user_id: number;
  address_type: 'shipping' | 'billing';
  first_name: string;
  last_name: string;
  company?: string;
  address_line1: string;
  address_line2?: string;
  city: string;
  state_province: string;
  postal_code: string;
  country: string;
  phone?: string;
  is_default: boolean;
  created_at: string;
}

export interface Order {
  id: number;
  order_number: string;
  user_id?: number;
  guest_email?: string;
  status: 'pending' | 'processing' | 'shipped' | 'delivered' | 'cancelled' | 'refunded';
  payment_status: 'pending' | 'paid' | 'failed' | 'refunded';
  payment_method?: 'stripe' | 'razorpay' | 'paypal';
  payment_intent_id?: string;
  subtotal: number;
  shipping_cost: number;
  tax: number;
  discount: number;
  total: number;
  currency: string;
  shipping_address_json: string;
  billing_address_json: string;
  customer_notes?: string;
  tracking_number?: string;
  shipped_at?: string;
  delivered_at?: string;
  cancelled_at?: string;
  created_at: string;
  updated_at: string;
}

export interface OrderItem {
  id: number;
  order_id: number;
  product_id: number;
  variant_id?: number;
  product_name: string;
  product_sku: string;
  size?: string;
  quantity: number;
  unit_price: number;
  total_price: number;
  created_at: string;
}

export interface CartItem {
  id: number;
  session_id: string;
  user_id?: number;
  product_id: number;
  variant_id?: number;
  quantity: number;
  created_at: string;
  updated_at: string;
}

export interface CartItemWithProduct extends CartItem {
  product: ProductWithImages;
  variant?: ProductVariant;
}

export interface Review {
  id: number;
  product_id: number;
  user_id?: number;
  order_id?: number;
  rating: number;
  title?: string;
  comment?: string;
  reviewer_name: string;
  reviewer_email: string;
  verified_purchase: boolean;
  is_approved: boolean;
  helpful_count: number;
  created_at: string;
}

export interface DiscountCode {
  id: number;
  code: string;
  type: 'percentage' | 'fixed';
  value: number;
  min_order_amount: number;
  max_uses?: number;
  current_uses: number;
  valid_from?: string;
  valid_until?: string;
  is_active: boolean;
  created_at: string;
}

export interface ShippingZone {
  id: number;
  name: string;
  countries: string; // JSON array
  base_rate: number;
  per_kg_rate: number;
  free_shipping_threshold: number;
  estimated_days_min?: number;
  estimated_days_max?: number;
  is_active: boolean;
  created_at: string;
}

// API Request/Response Types
export interface CreateOrderRequest {
  items: {
    product_id: number;
    variant_id?: number;
    quantity: number;
  }[];
  shipping_address: Omit<Address, 'id' | 'user_id' | 'created_at'>;
  billing_address: Omit<Address, 'id' | 'user_id' | 'created_at'>;
  customer_email: string;
  customer_notes?: string;
  discount_code?: string;
}

export interface PaymentIntentRequest {
  order_id: number;
  payment_method: 'stripe' | 'razorpay';
  return_url: string;
}

export interface ProductFilters {
  collection?: string;
  min_price?: number;
  max_price?: number;
  is_featured?: boolean;
  is_bestseller?: boolean;
  is_new_arrival?: boolean;
  search?: string;
}

// Cloudflare Bindings
export interface CloudflareBindings {
  DB: D1Database;
}
