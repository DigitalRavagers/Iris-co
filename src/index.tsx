import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { serveStatic } from 'hono/cloudflare-workers';
import type { CloudflareBindings } from './types/schema';
import * as db from './lib/db';
import * as payment from './lib/payment';
import * as seo from './lib/seo';

const app = new Hono<{ Bindings: CloudflareBindings }>();

// Enable CORS for API routes
app.use('/api/*', cors());

// Serve static files from public directory
app.use('/static/*', serveStatic({ root: './public' }));
app.use('/favicon.ico', serveStatic({ path: './public/favicon.ico' }));

// ============================================
// API ROUTES - PRODUCTS
// ============================================

app.get('/api/products', async (c) => {
  const { DB } = c.env;
  const collection = c.req.query('collection');
  const featured = c.req.query('featured') === 'true';
  const bestseller = c.req.query('bestseller') === 'true';
  const newArrival = c.req.query('new') === 'true';
  const search = c.req.query('search');

  const products = await db.getProducts(DB, {
    collection,
    is_featured: featured || undefined,
    is_bestseller: bestseller || undefined,
    is_new_arrival: newArrival || undefined,
    search
  });

  return c.json({ success: true, data: products });
});

app.get('/api/products/:slug', async (c) => {
  const { DB } = c.env;
  const slug = c.req.param('slug');

  const product = await db.getProductBySlug(DB, slug);

  if (!product) {
    return c.json({ success: false, error: 'Product not found' }, 404);
  }

  // Get reviews
  const reviews = await db.getProductReviews(DB, product.id);

  return c.json({ success: true, data: { product, reviews } });
});

app.get('/api/collections', async (c) => {
  return c.json({
    success: true,
    data: [
      {
        slug: 'festival-fusion',
        name: 'Festival Fusion',
        description: 'Rich, embellished kaftans for celebrations and special occasions'
      },
      {
        slug: 'resort-elegance',
        name: 'Resort Elegance',
        description: 'Breezy, vacation-ready kaftans for beach and leisure'
      },
      {
        slug: 'urban-chic',
        name: 'Urban Chic',
        description: 'Minimalist, sophisticated kaftans for everyday elegance'
      }
    ]
  });
});

// ============================================
// API ROUTES - CART
// ============================================

app.get('/api/cart/:sessionId', async (c) => {
  const { DB } = c.env;
  const sessionId = c.req.param('sessionId');

  const cart = await db.getCart(DB, sessionId);

  return c.json({ success: true, data: cart });
});

app.post('/api/cart', async (c) => {
  const { DB } = c.env;
  const { sessionId, productId, variantId, quantity } = await c.req.json();

  await db.addToCart(DB, sessionId, productId, variantId, quantity);

  return c.json({ success: true, message: 'Item added to cart' });
});

app.put('/api/cart/:itemId', async (c) => {
  const { DB } = c.env;
  const itemId = parseInt(c.req.param('itemId'));
  const { quantity } = await c.req.json();

  await db.updateCartItem(DB, itemId, quantity);

  return c.json({ success: true, message: 'Cart updated' });
});

app.delete('/api/cart/:itemId', async (c) => {
  const { DB } = c.env;
  const itemId = parseInt(c.req.param('itemId'));

  await db.removeFromCart(DB, itemId);

  return c.json({ success: true, message: 'Item removed from cart' });
});

// ============================================
// API ROUTES - CHECKOUT & ORDERS
// ============================================

app.post('/api/orders', async (c) => {
  const { DB } = c.env;
  const orderData = await c.req.json();

  // Validate cart items
  const cart = await db.getCart(DB, orderData.sessionId);
  if (cart.length === 0) {
    return c.json({ success: false, error: 'Cart is empty' }, 400);
  }

  // Calculate totals
  let subtotal = 0;
  const items = cart.map(item => {
    subtotal += item.product.price * item.quantity;
    return {
      product_id: item.product_id,
      variant_id: item.variant_id,
      quantity: item.quantity
    };
  });

  // Get shipping zone and calculate shipping
  const shippingZone = await db.getShippingZoneByCountry(DB, orderData.shipping_address.country);
  const shipping_cost = shippingZone ? db.calculateShipping(shippingZone, subtotal) : 0;

  // Apply discount if provided
  let discount = 0;
  if (orderData.discount_code) {
    const discountCode = await db.validateDiscountCode(DB, orderData.discount_code, subtotal);
    if (discountCode) {
      discount = discountCode.type === 'percentage'
        ? subtotal * (discountCode.value / 100)
        : discountCode.value;
      await db.applyDiscountCode(DB, discountCode.id);
    }
  }

  // Calculate tax (example: 10% - adjust based on country)
  const tax = (subtotal - discount) * 0.1;
  const total = subtotal + shipping_cost + tax - discount;

  // Generate order number
  const orderNumber = `IRIS${Date.now()}${Math.random().toString(36).substring(7).toUpperCase()}`;

  // Determine currency based on shipping country
  const currency = payment.getCurrencyByCountry(orderData.shipping_address.country);

  // Create order
  const orderId = await db.createOrder(DB, {
    order_number: orderNumber,
    guest_email: orderData.customer_email,
    items,
    shipping_address: orderData.shipping_address,
    billing_address: orderData.billing_address,
    subtotal,
    shipping_cost,
    tax,
    discount,
    total,
    currency
  });

  // Clear cart
  await db.clearCart(DB, orderData.sessionId);

  return c.json({
    success: true,
    data: {
      order_id: orderId,
      order_number: orderNumber,
      total,
      currency
    }
  });
});

app.get('/api/orders/:orderNumber', async (c) => {
  const { DB } = c.env;
  const orderNumber = c.req.param('orderNumber');

  const order = await db.getOrderByNumber(DB, orderNumber);
  if (!order) {
    return c.json({ success: false, error: 'Order not found' }, 404);
  }

  const items = await db.getOrderItems(DB, order.id);

  return c.json({ success: true, data: { order, items } });
});

// ============================================
// API ROUTES - PAYMENT
// ============================================

app.post('/api/payment/create-intent', async (c) => {
  const { DB } = c.env;
  const { order_id, payment_method } = await c.req.json();

  const order = await db.getOrder(DB, order_id);
  if (!order) {
    return c.json({ success: false, error: 'Order not found' }, 404);
  }

  try {
    if (payment_method === 'stripe') {
      const stripeKey = c.env.STRIPE_SECRET_KEY || 'sk_test_placeholder';
      const intent = await payment.createStripePaymentIntent(
        stripeKey,
        order.total,
        order.currency,
        order.id,
        order.guest_email || ''
      );

      await db.updateOrderPaymentStatus(DB, order.id, 'pending', intent.paymentIntentId);

      return c.json({
        success: true,
        data: {
          client_secret: intent.clientSecret,
          payment_intent_id: intent.paymentIntentId
        }
      });
    } else if (payment_method === 'razorpay') {
      const razorpayKey = c.env.RAZORPAY_KEY_ID || 'rzp_test_placeholder';
      const razorpaySecret = c.env.RAZORPAY_KEY_SECRET || 'placeholder';
      
      const razorpayOrder = await payment.createRazorpayOrder(
        razorpayKey,
        razorpaySecret,
        order.total,
        order.currency,
        order.id
      );

      return c.json({
        success: true,
        data: razorpayOrder
      });
    }

    return c.json({ success: false, error: 'Invalid payment method' }, 400);
  } catch (error: any) {
    return c.json({ success: false, error: error.message }, 500);
  }
});

app.post('/api/payment/confirm', async (c) => {
  const { DB } = c.env;
  const { order_id, payment_intent_id, payment_method } = await c.req.json();

  try {
    let verified = false;

    if (payment_method === 'stripe') {
      const stripeKey = c.env.STRIPE_SECRET_KEY || 'sk_test_placeholder';
      verified = await payment.verifyStripePayment(stripeKey, payment_intent_id);
    }

    if (verified) {
      await db.updateOrderPaymentStatus(DB, order_id, 'paid', payment_intent_id);
      return c.json({ success: true, message: 'Payment confirmed' });
    } else {
      await db.updateOrderPaymentStatus(DB, order_id, 'failed');
      return c.json({ success: false, error: 'Payment verification failed' }, 400);
    }
  } catch (error: any) {
    return c.json({ success: false, error: error.message }, 500);
  }
});

// ============================================
// API ROUTES - REVIEWS
// ============================================

app.post('/api/reviews', async (c) => {
  const { DB } = c.env;
  const reviewData = await c.req.json();

  await db.createReview(DB, reviewData);

  return c.json({ success: true, message: 'Review submitted for approval' });
});

// ============================================
// API ROUTES - SHIPPING
// ============================================

app.get('/api/shipping/:country', async (c) => {
  const { DB } = c.env;
  const country = c.req.param('country');
  const cartTotal = parseFloat(c.req.query('total') || '0');

  const zone = await db.getShippingZoneByCountry(DB, country);
  if (!zone) {
    return c.json({ success: false, error: 'Shipping not available to this country' }, 400);
  }

  const cost = db.calculateShipping(zone, cartTotal);

  return c.json({
    success: true,
    data: {
      cost,
      free_threshold: zone.free_shipping_threshold,
      estimated_days: `${zone.estimated_days_min}-${zone.estimated_days_max} days`
    }
  });
});

// ============================================
// SEO ROUTES
// ============================================

app.get('/sitemap.xml', async (c) => {
  const { DB } = c.env;
  const products = await db.getProducts(DB);
  const baseUrl = 'https://irisandco.com'; // Update with actual domain

  const sitemap = seo.generateSitemap(products, baseUrl);

  c.header('Content-Type', 'application/xml');
  return c.body(sitemap);
});

app.get('/robots.txt', (c) => {
  const robots = `User-agent: *
Allow: /
Sitemap: https://irisandco.com/sitemap.xml

# Disallow admin routes
Disallow: /admin/
Disallow: /api/`;

  c.header('Content-Type', 'text/plain');
  return c.body(robots);
});

// Chatbot API endpoint
app.post('/api/chatbot', async (c) => {
  try {
    const { message, conversationHistory, brandContext } = await c.req.json();
    
    // Use rule-based responses (reliable and instant)
    // TO ENABLE GEMINI AI: Set USE_GEMINI_AI = true when API key is working
    const USE_GEMINI_AI = false;
    const GEMINI_API_KEY = 'AIzaSyBvEMBb_JM6d34-txOLltQS5_XFNYK-Q_g';
    
    if (!USE_GEMINI_AI) {
      // Smart rule-based chatbot responses
      const userMessage = message.toLowerCase();
      let response = '';
      
      if (userMessage.includes('hello') || userMessage.includes('hi') || userMessage.includes('hey')) {
        response = "👋 Welcome to IRIS & CO! I'm here to help you discover our revolutionary adjustable kaftans. Our kaftans adapt to your changing body throughout the day - one garment, three fits, infinite confidence. What would you like to know?";
      } else if (userMessage.includes('adjustable') || userMessage.includes('how does') || userMessage.includes('work') || userMessage.includes('system')) {
        response = "Our revolutionary adjustable system features a built-in intelligent belt that lets you control your fit in seconds! ✨\n\n🌅 **Morning Energy**: Tighten for a form-fitting, powerful silhouette\n☀️ **Afternoon Comfort**: Loosen for breathable ease during midday\n🌙 **Evening Calm**: Flow freely for maximum relaxation\n\nIt's designed to adapt to your body's natural changes throughout the day. Would you like to see our collections?";
      } else if (userMessage.includes('size') || userMessage.includes('sizing') || userMessage.includes('fit')) {
        response = "Great question! Our kaftans come in sizes S, M, L, XL, and XXL. Because of the adjustable belt system, each size fits a wider range than traditional clothing - it's truly 'one-size-fits-many'! 📏\n\nThe adjustability means you don't have to worry about daily fluctuations or body changes. Which collection interests you most?";
      } else if (userMessage.includes('collection') || userMessage.includes('style') || userMessage.includes('festival') || userMessage.includes('resort') || userMessage.includes('urban')) {
        response = "We have three stunning collections! 🎨\n\n💎 **Festival Fusion** - Rich, embellished kaftans perfect for celebrations and special occasions (Emerald, Fuchsia, Burgundy)\n\n🏖️ **Resort Elegance** - Breezy, vacation-ready kaftans that flow from beach to dinner effortlessly (Turquoise, Sage, Mint, Lavender)\n\n🏙️ **Urban Chic** - Minimalist everyday elegance that transforms from boardroom to brunch (Navy, Champagne, Ivory, Blush)\n\nWhich vibe speaks to you?";
      } else if (userMessage.includes('price') || userMessage.includes('cost') || userMessage.includes('how much')) {
        response = "Our premium kaftans range from $129-$199 USD 💰\n\nThey're investment pieces designed to replace multiple outfits in your wardrobe. Plus, we offer:\n✨ Free shipping on orders over $150\n✨ 30-day returns\n✨ Premium breathable fabrics\n✨ Zero maintenance (machine washable, no ironing!)\n\nWould you like to explore a specific collection?";
      } else if (userMessage.includes('shipping') || userMessage.includes('delivery') || userMessage.includes('ship')) {
        response = "We ship globally! 🌍\n\n📦 **Free shipping** on orders over $150\n📦 Standard delivery: 5-7 business days\n📦 Express options available at checkout\n\nAll orders are carefully packaged and tracked. Where would you like us to ship?";
      } else if (userMessage.includes('return') || userMessage.includes('refund') || userMessage.includes('exchange')) {
        response = "We want you to love your kaftan! 💕\n\n✅ 30-day return policy\n✅ Free returns on all orders\n✅ Full refund or exchange\n✅ No questions asked\n\nJust reach out to hello@irisandco.com if you need to make a return. Your satisfaction is our priority!";
      } else if (userMessage.includes('founder') || userMessage.includes('nancy') || userMessage.includes('story') || userMessage.includes('brand')) {
        response = "IRIS & CO was founded by Nancy John, who experienced firsthand the frustration of clothes that don't adapt to women's changing bodies. 👗\n\nShe asked: *Why can't one garment adapt to you, instead of you adapting to it?*\n\nThat question led to our revolutionary adjustable kaftan system. We're not just selling kaftans - we're offering freedom, confidence, and comfort that moves with you. It's your mood, your fit, your power! 💪";
      } else if (userMessage.includes('fabric') || userMessage.includes('material') || userMessage.includes('quality')) {
        response = "We use only premium, breathable fabrics that drape beautifully at any fit level! ✨\n\n🌟 Luxurious feel against your skin\n🌟 Wrinkle-resistant\n🌟 Machine washable\n🌟 No dry cleaning needed\n🌟 Holds color beautifully\n\nOur kaftans are designed to make you feel incredible while requiring zero maintenance. Real luxury for real life!";
      } else {
        response = "I'd love to help you find your perfect kaftan! 😊\n\nHere's what I can tell you about:\n• Our revolutionary adjustable system\n• Three curated collections (Festival, Resort, Urban)\n• Sizing and fit guidance\n• Pricing and shipping\n• Returns and exchanges\n• Our founder Nancy's story\n\nWhat would you like to know more about?";
      }
      
      return c.json({ response });
    }
    
    // Gemini AI implementation (when enabled)
    const apiKey = GEMINI_API_KEY;
    const apiEndpoint = 'https://generativelanguage.googleapis.com/v1/models/gemini-pro:generateContent';
    
    // Build Gemini-format conversation
    const contents = [];
    
    // Add brand context as first user message
    if (brandContext) {
      contents.push({
        role: 'user',
        parts: [{ text: brandContext }]
      });
      contents.push({
        role: 'model',
        parts: [{ text: 'Understood! I am now your AI shopping assistant for IRIS & CO. I will help customers with empowering, authentic guidance about our revolutionary adjustable kaftans that adapt to women\'s changing bodies throughout the day. How can I assist you?' }]
      });
    }
    
    // Add conversation history
    if (conversationHistory && conversationHistory.length > 0) {
      conversationHistory.forEach((msg: any) => {
        if (msg.role === 'user' || msg.role === 'model') {
          contents.push({
            role: msg.role,
            parts: [{ text: msg.content }]
          });
        }
      });
    }
    
    // Add current user message
    contents.push({
      role: 'user',
      parts: [{ text: message }]
    });
    
    const requestBody = {
      contents,
      generationConfig: {
        temperature: 0.7,
        topK: 40,
        topP: 0.95,
        maxOutputTokens: 500,
      }
    };
    
    const response = await fetch(`${apiEndpoint}?key=${apiKey}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(requestBody)
    });
    
    if (!response.ok) {
      const errorText = await response.text();
      console.error('Gemini API Error:', response.status, errorText);
      throw new Error(`Gemini API error: ${response.status}`);
    }
    
    const data = await response.json();
    
    // Extract response text
    if (data.candidates && data.candidates[0]?.content?.parts?.[0]?.text) {
      return c.json({ response: data.candidates[0].content.parts[0].text });
    }
    
    throw new Error('Invalid response format from Gemini API');
    
  } catch (error: any) {
    console.error('Chatbot API Error:', error);
    return c.json({ 
      error: 'Failed to get chatbot response',
      details: error.message 
    }, 500);
  }
});

// ============================================
// FRONTEND PAGES
// ============================================

app.get('/', async (c) => {
  const { DB } = c.env;
  
  // Load featured and bestseller products for homepage
  const featured = await db.getProducts(DB, { is_featured: true });
  const bestsellers = await db.getProducts(DB, { is_bestseller: true });
  
  return c.html(`
    <!DOCTYPE html>
    <html lang="en">
    <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>IRIS & CO - Embrace Your Power, Celebrate Your Curves</title>
        <meta name="description" content="Revolutionary adjustable kaftans that adapt to your changing body and mood. One garment, three fits, infinite confidence. For every woman, every body, every moment." />
        
        <!-- Google Fonts -->
        <link rel="preconnect" href="https://fonts.googleapis.com">
        <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
        <link href="https://fonts.googleapis.com/css2?family=Playfair+Display:wght@400;600;700&family=Inter:wght@300;400;500;600;700&display=swap" rel="stylesheet">
        
        <!-- Font Awesome -->
        <link href="https://cdn.jsdelivr.net/npm/@fortawesome/fontawesome-free@6.4.0/css/all.min.css" rel="stylesheet">
        
        <!-- Custom Styles -->
        <link href="/static/css/main.css" rel="stylesheet">
    </head>
    <body>
        <!-- Pre-loader Animation -->
        <div id="preloader">
            <div class="preloader-text">
                Embrace Your Power—Celebrate Your Curves
            </div>
        </div>

        <!-- Header -->
        <header class="main-header">
            <div class="header-container">
                <a href="/" class="logo">
                    IRIS<span class="logo-crimson">&</span>CO
                </a>
                
                <nav class="main-nav">
                    <ul>
                        <li><a href="/shop">Shop All</a></li>
                        <li><a href="#collections">Collections</a></li>
                        <li><a href="/about">Our Story</a></li>
                        <li><a href="/contact">Contact</a></li>
                    </ul>
                </nav>
                
                <div class="header-actions">
                    <button class="icon-btn" id="search-btn" aria-label="Search">
                        <i class="fas fa-search"></i>
                    </button>
                    <button class="icon-btn" onclick="openCart()" aria-label="Shopping Cart">
                        <i class="fas fa-shopping-bag"></i>
                        <span class="cart-count">0</span>
                    </button>
                </div>
            </div>
        </header>

        <!-- Hero Carousel Section -->
        <section class="hero">
            <!-- Carousel Slides with Beautiful Lifestyle Images -->
            <div class="hero-carousel">
                <!-- Slide 1: Effortless Elegance - Emerald kaftan in luxury interior -->
                <div class="hero-slide active" style="background-image: url('https://cdn1.genspark.ai/user-upload-image/5_generated/5d3a6984-158c-4a7c-a93d-4b70d260ec6e.jpeg');"></div>
                
                <!-- Slide 2: Empowering - Fuchsia kaftan on rooftop at sunset -->
                <div class="hero-slide" style="background-image: url('https://cdn1.genspark.ai/user-upload-image/5_generated/5dc27a7a-8e0c-47aa-bf89-6b3f20b66631.jpeg');"></div>
                
                <!-- Slide 3: Authentic - Sage kaftan in cozy home setting -->
                <div class="hero-slide" style="background-image: url('https://cdn1.genspark.ai/user-upload-image/5_generated/a2f8b12e-edae-4cc4-b92b-29cadea8853a.jpeg');"></div>
                
                <!-- Slide 4: Inclusive - Three diverse women on beach -->
                <div class="hero-slide" style="background-image: url('https://cdn1.genspark.ai/user-upload-image/5_generated/20674dcc-abcb-4a92-8d4a-e7c6aa16f7ab.jpeg');"></div>
                
                <!-- Slide 5: Contemporary - Navy kaftan blending tradition and modern -->
                <div class="hero-slide" style="background-image: url('https://cdn1.genspark.ai/user-upload-image/5_generated/c8b71469-d8e4-4de0-86c3-d376f69805e3.jpeg');"></div>
            </div>

            <!-- Hero Content with Rotating Taglines -->
            <div class="hero-content">
                <div class="hero-tagline-container">
                    <!-- Option 1: Empowering (PRIMARY) -->
                    <div class="hero-tagline active">
                        <h1>Embrace Your Power</h1>
                        <p>Celebrate your curves, own your confidence</p>
                    </div>
                    
                    <!-- Supportive with USP -->
                    <div class="hero-tagline">
                        <h1>Your Body Changes</h1>
                        <p>One kaftan that adapts to your every mood and moment</p>
                    </div>
                    
                    <!-- Authentic -->
                    <div class="hero-tagline">
                        <h1>Real Comfort</h1>
                        <p>For real women, every single day</p>
                    </div>
                    
                    <!-- Inclusive -->
                    <div class="hero-tagline">
                        <h1>For Every Woman</h1>
                        <p>Every body, every moment, every mood</p>
                    </div>
                    
                    <!-- Functional -->
                    <div class="hero-tagline">
                        <h1>Boardroom to Brunch</h1>
                        <p>Effortless style that moves with your day</p>
                    </div>
                </div>
                
                <div class="hero-ctas">
                    <a href="#story" class="btn btn-primary">Discover Our Story</a>
                    <a href="#collections" class="btn btn-secondary">Shop Now</a>
                </div>
            </div>

            <!-- Carousel Indicators -->
            <div class="hero-carousel-indicators">
                <div class="hero-carousel-indicator active"></div>
                <div class="hero-carousel-indicator"></div>
                <div class="hero-carousel-indicator"></div>
                <div class="hero-carousel-indicator"></div>
                <div class="hero-carousel-indicator"></div>
            </div>
        </section>

        <!-- Brand Story Section -->
        <section class="brand-story" id="story">
            <div class="brand-story-container">
                <div class="brand-story-grid">
                    <div class="brand-story-content">
                        <h2>The Problem We <span class="story-highlight">Finally Solved</span></h2>
                        <p>Every woman knows the frustration. Your body changes throughout the day - morning confidence, afternoon bloating, evening exhaustion. Your mood shifts. Your needs evolve.</p>
                        
                        <p>Traditional clothes don't understand this. They're designed for one moment, one body, one mood. You're forced to change outfits, adjust constantly, or suffer in discomfort.</p>
                        
                        <p><strong>We asked: Why can't one garment adapt to you, instead of you adapting to it?</strong></p>
                        
                        <p>That question led to something revolutionary - a kaftan with an intelligent built-in belt system that adjusts to your changing body throughout the day. Tight and form-fitting when you want power. Moderate when you need comfort. Loose when you want to breathe.</p>
                        
                        <p>It's not just a kaftan. It's freedom. It's confidence. It's your mood, your fit, your power.</p>
                        
                        <div class="story-founder">
                            <p class="founder-name">Nancy John</p>
                            <p class="founder-title">Founder, IRIS & CO</p>
                        </div>
                    </div>
                    
                    <div class="brand-story-visual">
                        <img src="https://cdn1.genspark.ai/user-upload-image/5_generated/5dc27a7a-8e0c-47aa-bf89-6b3f20b66631.jpeg" 
                             alt="Nancy John - Founder of IRIS & CO" 
                             loading="lazy">
                    </div>
                </div>
            </div>
        </section>

        <!-- Revolutionary USP Section -->
        <section class="revolutionary-usp">
            <div class="usp-container">
                <h2>The Revolutionary Kaftan System</h2>
                <p class="usp-subtitle">One garment. Three fits. Infinite confidence.</p>
                
                <div class="usp-features">
                    <div class="usp-feature">
                        <div class="usp-icon">
                            <i class="fas fa-adjust"></i>
                        </div>
                        <h3>Intelligent Belt System</h3>
                        <p>Built-in adjustable belt that lets you control your fit in seconds. From boardroom-ready to evening-relaxed with one simple adjustment.</p>
                    </div>
                    
                    <div class="usp-feature">
                        <div class="usp-icon">
                            <i class="fas fa-heartbeat"></i>
                        </div>
                        <h3>Adapts to Your Body</h3>
                        <p>Your body changes - bloating, weight fluctuation, posture shifts. Our kaftan moves with you, not against you. Comfort that lasts all day.</p>
                    </div>
                    
                    <div class="usp-feature">
                        <div class="usp-icon">
                            <i class="fas fa-magic"></i>
                        </div>
                        <h3>Mood-Responsive Design</h3>
                        <p>Feeling powerful? Tighten it. Need comfort? Loosen it. Want flow? Let it breathe. Your mood dictates your fit, not the other way around.</p>
                    </div>
                    
                    <div class="usp-feature">
                        <div class="usp-icon">
                            <i class="fas fa-gem"></i>
                        </div>
                        <h3>Premium Fabrics</h3>
                        <p>Luxurious fabrics that drape beautifully at any fit level. Breathable, wrinkle-resistant, and designed to make you feel incredible.</p>
                    </div>
                    
                    <div class="usp-feature">
                        <div class="usp-icon">
                            <i class="fas fa-clock"></i>
                        </div>
                        <h3>Zero Maintenance</h3>
                        <p>No ironing. No dry cleaning. No complicated care. Machine washable luxury that fits into your real life.</p>
                    </div>
                    
                    <div class="usp-feature">
                        <div class="usp-icon">
                            <i class="fas fa-globe-americas"></i>
                        </div>
                        <h3>Global Elegance</h3>
                        <p>Rooted in Indian craftsmanship, designed for the modern global woman. Tradition reimagined for today's world.</p>
                    </div>
                </div>
            </div>
        </section>

        <!-- Emotional Journey Section -->
        <section class="emotional-journey">
            <div class="journey-container">
                <div class="journey-header">
                    <h2>One Kaftan, Three Moods</h2>
                    <p>Your day is a journey. Your kaftan should be too. Watch how one garment transforms with you from morning energy to evening calm.</p>
                </div>
                
                <div class="journey-timeline">
                    <div class="journey-moment">
                        <div class="journey-visual">
                            <img src="https://cdn1.genspark.ai/user-upload-image/5_generated/5d3a6984-158c-4a7c-a93d-4b70d260ec6e.jpeg" 
                                 alt="Morning Energy - Form-fitting kaftan confidence" 
                                 loading="lazy">
                        </div>
                        <span class="journey-time">Morning Energy</span>
                        <h3>Tighten & Conquer</h3>
                        <p>Start your day with power. Adjust the belt for a form-fitting silhouette that commands attention in meetings, presentations, and power moments.</p>
                    </div>
                    
                    <div class="journey-moment">
                        <div class="journey-visual">
                            <img src="https://cdn1.genspark.ai/user-upload-image/5_generated/a2f8b12e-edae-4cc4-b92b-29cadea8853a.jpeg" 
                                 alt="Afternoon Comfort - Moderate fit for work" 
                                 loading="lazy">
                        </div>
                        <span class="journey-time">Afternoon Flow</span>
                        <h3>Ease Into Comfort</h3>
                        <p>Midday bloating? Post-lunch fatigue? Simply loosen the belt for breathable comfort while maintaining professional elegance.</p>
                    </div>
                    
                    <div class="journey-moment">
                        <div class="journey-visual">
                            <img src="https://cdn1.genspark.ai/user-upload-image/5_generated/c8b71469-d8e4-4de0-86c3-d376f69805e3.jpeg" 
                                 alt="Evening Relaxation - Loose flowing kaftan" 
                                 loading="lazy">
                        </div>
                        <span class="journey-time">Evening Calm</span>
                        <h3>Flow & Breathe</h3>
                        <p>Unwind completely. Loosen the belt fully for maximum flow and relaxation. Effortless elegance that lets you truly breathe at home or evening events.</p>
                    </div>
                </div>
            </div>
        </section>

        <!-- Quick Filters -->
        <div class="quick-filters">
            <div class="filter-container">
                <button class="filter-btn active" data-collection="all">All Kaftans</button>
                <button class="filter-btn" data-collection="festival-fusion">Festival Fusion</button>
                <button class="filter-btn" data-collection="resort-elegance">Resort Elegance</button>
                <button class="filter-btn" data-collection="urban-chic">Urban Chic</button>
                <button class="filter-btn" data-collection="new">New Arrivals</button>
                <button class="filter-btn" data-collection="bestsellers">Bestsellers</button>
            </div>
        </div>

        <!-- Collections Section -->
        <section class="section" id="collections">
            <div class="section-header">
                <h2 class="section-title">Find Your Power</h2>
                <p class="section-subtitle">Each collection is designed for your unique journey - celebration, escape, or everyday confidence</p>
            </div>
            
            <div class="collections-grid">
                <div class="collection-card" onclick="window.location='/shop?collection=festival-fusion'">
                    <img src="https://cdn1.genspark.ai/user-upload-image/5_generated/5d3a6984-158c-4a7c-a93d-4b70d260ec6e.jpeg" 
                         alt="Festival Fusion Collection - Emerald kaftan with gold embroidery"
                         loading="lazy">
                    <div class="collection-overlay">
                        <h3 class="collection-name">Festival Fusion</h3>
                        <p class="collection-count">Command attention. Rich, embellished kaftans that adapt from ceremony to celebration.</p>
                    </div>
                </div>
                
                <div class="collection-card" onclick="window.location='/shop?collection=resort-elegance'">
                    <img src="https://cdn1.genspark.ai/user-upload-image/5_generated/044cc215-8961-4390-bed3-43edf606907f.jpeg" 
                         alt="Resort Elegance Collection - Turquoise kaftan on beach"
                         loading="lazy">
                    <div class="collection-overlay">
                        <h3 class="collection-name">Resort Elegance</h3>
                        <p class="collection-count">Escape in comfort. Breezy vacation kaftans that flow from beach to dinner effortlessly.</p>
                    </div>
                </div>
                
                <div class="collection-card" onclick="window.location='/shop?collection=urban-chic'">
                    <img src="https://cdn1.genspark.ai/user-upload-image/5_generated/5a6b3fc7-38d3-4bdd-beab-62aa9d4e9fe3.jpeg" 
                         alt="Urban Chic Collection - Navy kaftan in modern city"
                         loading="lazy">
                    <div class="collection-overlay">
                        <h3 class="collection-name">Urban Chic</h3>
                        <p class="collection-count">Own every day. Minimalist elegance that transforms from boardroom to brunch.</p>
                    </div>
                </div>
            </div>
        </section>

        <!-- Featured Products -->
        <section class="section" style="background: var(--warm-gray);">
            <div class="section-header">
                <h2 class="section-title">Featured Kaftans</h2>
                <p class="section-subtitle">Handpicked styles that define elegance</p>
            </div>
            
            <div class="products-grid" id="featured-products">
                ${featured.slice(0, 4).map(product => {
                  const primaryImage = product.images.find(img => img.is_primary) || product.images[0];
                  return `
                    <div class="product-card" data-product-id="${product.id}">
                      <div class="product-image-container">
                        <img src="${primaryImage?.url || ''}" 
                             alt="${product.name}" 
                             class="product-image"
                             loading="lazy">
                        <span class="product-badge">Featured</span>
                        <button class="product-quick-view" onclick="openQuickView('${product.slug}')">
                          Quick View
                        </button>
                      </div>
                      <div class="product-info">
                        <div class="product-collection">${product.collection === 'festival-fusion' ? 'Festival Fusion' : product.collection === 'resort-elegance' ? 'Resort Elegance' : 'Urban Chic'}</div>
                        <h3 class="product-name">${product.name}</h3>
                        <div class="product-price">
                          <span class="price-current">$${product.price.toFixed(2)}</span>
                          ${product.compare_at_price ? `<span class="price-original">$${product.compare_at_price.toFixed(2)}</span>` : ''}
                        </div>
                      </div>
                    </div>
                  `;
                }).join('')}
            </div>
        </section>

        <!-- Trust Signals -->
        <section class="trust-section">
            <div class="trust-grid">
                <div class="trust-item">
                    <div class="trust-icon"><i class="fas fa-globe"></i></div>
                    <h3 class="trust-title">Global Shipping</h3>
                    <p class="trust-desc">Free shipping on orders over $200</p>
                </div>
                <div class="trust-item">
                    <div class="trust-icon"><i class="fas fa-exchange-alt"></i></div>
                    <h3 class="trust-title">Easy Exchanges</h3>
                    <p class="trust-desc">30-day hassle-free returns</p>
                </div>
                <div class="trust-item">
                    <div class="trust-icon"><i class="fas fa-lock"></i></div>
                    <h3 class="trust-title">Secure Payments</h3>
                    <p class="trust-desc">Stripe & Razorpay protected</p>
                </div>
                <div class="trust-item">
                    <div class="trust-icon"><i class="fas fa-headset"></i></div>
                    <h3 class="trust-title">24/7 Support</h3>
                    <p class="trust-desc">Always here to help you</p>
                </div>
            </div>
        </section>

        <!-- Bestsellers -->
        <section class="section">
            <div class="section-header">
                <h2 class="section-title">Customer Favorites</h2>
                <p class="section-subtitle">Our most-loved kaftans</p>
            </div>
            
            <div class="products-grid" id="bestseller-products">
                ${bestsellers.slice(0, 4).map(product => {
                  const primaryImage = product.images.find(img => img.is_primary) || product.images[0];
                  return `
                    <div class="product-card" onclick="window.location='/shop/${product.slug}'">
                      <div class="product-image-container">
                        <img src="${primaryImage?.url || ''}" 
                             alt="${product.name}" 
                             class="product-image"
                             loading="lazy">
                        <span class="product-badge">Bestseller</span>
                      </div>
                      <div class="product-info">
                        <div class="product-collection">${product.collection === 'festival-fusion' ? 'Festival Fusion' : product.collection === 'resort-elegance' ? 'Resort Elegance' : 'Urban Chic'}</div>
                        <h3 class="product-name">${product.name}</h3>
                        <div class="product-price">
                          <span class="price-current">$${product.price.toFixed(2)}</span>
                          ${product.compare_at_price ? `<span class="price-original">$${product.compare_at_price.toFixed(2)}</span>` : ''}
                        </div>
                      </div>
                    </div>
                  `;
                }).join('')}
            </div>
        </section>

        <!-- Footer -->
        <footer class="main-footer">
            <div class="footer-content">
                <div class="footer-section">
                    <h3>IRIS & CO</h3>
                    <p style="margin-top: 16px; color: rgba(255,255,255,0.7); line-height: 1.8;">
                        Effortless Elegance—Your Mood, Your Fit, Your Power.
                    </p>
                </div>
                
                <div class="footer-section">
                    <h3>Shop</h3>
                    <ul>
                        <li><a href="/shop">All Kaftans</a></li>
                        <li><a href="/shop?collection=festival-fusion">Festival Fusion</a></li>
                        <li><a href="/shop?collection=resort-elegance">Resort Elegance</a></li>
                        <li><a href="/shop?collection=urban-chic">Urban Chic</a></li>
                    </ul>
                </div>
                
                <div class="footer-section">
                    <h3>Support</h3>
                    <ul>
                        <li><a href="/contact">Contact Us</a></li>
                        <li><a href="/shipping">Shipping Info</a></li>
                        <li><a href="/returns">Returns Policy</a></li>
                        <li><a href="/size-guide">Size Guide</a></li>
                    </ul>
                </div>
                
                <div class="footer-section">
                    <h3>Connect</h3>
                    <ul>
                        <li><a href="#"><i class="fab fa-instagram"></i> Instagram</a></li>
                        <li><a href="#"><i class="fab fa-facebook"></i> Facebook</a></li>
                        <li><a href="#"><i class="fab fa-pinterest"></i> Pinterest</a></li>
                        <li><a href="#"><i class="fab fa-tiktok"></i> TikTok</a></li>
                    </ul>
                </div>
            </div>
            
            <div class="footer-bottom">
                <p>&copy; 2025 IRIS & CO. All rights reserved.</p>
            </div>
        </footer>

        <!-- JavaScript -->
        <script src="/static/js/app.js"></script>
        <script src="/static/js/chatbot.js"></script>
    </body>
    </html>
  `);
});

// Shop page
app.get('/shop', async (c) => {
  const { DB } = c.env;
  const products = await db.getProducts(DB);
  
  return c.html(`
    <!DOCTYPE html>
    <html lang="en">
    <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Shop All Kaftans - IRIS & CO</title>
        <script src="https://cdn.tailwindcss.com"></script>
        <script>
          tailwind.config = {
            theme: {
              extend: {
                colors: {
                  fuchsia: '#FF1493',
                  seagreen: '#2E8B57'
                }
              }
            }
          }
        </script>
        <link href="https://cdn.jsdelivr.net/npm/@fortawesome/fontawesome-free@6.4.0/css/all.min.css" rel="stylesheet">
    </head>
    <body class="bg-gray-50">
        <!-- Same header as homepage -->
        <header class="bg-white shadow-sm sticky top-0 z-50">
            <nav class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
                <div class="flex justify-between items-center">
                    <a href="/" class="text-2xl font-bold text-fuchsia">IRIS & CO.</a>
                    <div class="hidden md:flex space-x-8">
                        <a href="/shop" class="text-fuchsia font-semibold">Shop</a>
                        <a href="/collections" class="text-gray-700 hover:text-fuchsia">Collections</a>
                        <a href="/about" class="text-gray-700 hover:text-fuchsia">About</a>
                        <a href="/contact" class="text-gray-700 hover:text-fuchsia">Contact</a>
                    </div>
                    <div class="flex items-center space-x-4">
                        <a href="/cart" class="text-gray-700 hover:text-fuchsia">
                            <i class="fas fa-shopping-bag"></i>
                        </a>
                    </div>
                </div>
            </nav>
        </header>

        <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
            <h1 class="text-4xl font-bold mb-8">All Kaftans</h1>
            
            <div class="grid md:grid-cols-3 lg:grid-cols-4 gap-6" id="products">
                ${products.map(p => `
                  <div class="bg-white rounded-lg shadow-md overflow-hidden group cursor-pointer" onclick="window.location='/shop/${p.slug}'">
                      <div class="relative h-80">
                          <img src="${p.images[0]?.url}" alt="${p.name}" class="w-full h-full object-cover group-hover:scale-105 transition-transform" />
                          ${p.is_featured ? '<span class="absolute top-2 left-2 bg-fuchsia text-white px-3 py-1 rounded-full text-sm">Featured</span>' : ''}
                      </div>
                      <div class="p-4">
                          <h3 class="font-bold text-lg mb-2">${p.name}</h3>
                          <p class="text-gray-600 text-sm mb-2 line-clamp-2">${p.description}</p>
                          <div class="flex justify-between items-center">
                              <span class="text-xl font-bold text-fuchsia">$${p.price}</span>
                              ${p.compare_at_price ? `<span class="text-gray-400 line-through">$${p.compare_at_price}</span>` : ''}
                          </div>
                      </div>
                  </div>
                `).join('')}
            </div>
        </div>
    </body>
    </html>
  `);
});

// ============================================
// COMPANY PAGES
// ============================================

// Privacy Policy
app.get('/privacy-policy', (c) => {
  return c.html(`
    <!DOCTYPE html>
    <html lang="en">
    <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Privacy Policy - IRIS & CO</title>
        <link href="https://fonts.googleapis.com/css2?family=Playfair+Display:wght@400;600;700&family=Inter:wght@300;400;500;600;700&display=swap" rel="stylesheet">
        <link href="https://cdn.jsdelivr.net/npm/@fortawesome/fontawesome-free@6.4.0/css/all.min.css" rel="stylesheet">
        <link href="/static/css/main.css" rel="stylesheet">
    </head>
    <body>
        <header class="main-header">
            <div class="header-container">
                <a href="/" class="logo">IRIS<span class="logo-fuchsia">&</span>CO</a>
                <nav class="main-nav">
                    <ul>
                        <li><a href="/shop">Shop All</a></li>
                        <li><a href="/#collections">Collections</a></li>
                        <li><a href="/about">Our Story</a></li>
                        <li><a href="/contact">Contact</a></li>
                    </ul>
                </nav>
                <div class="header-actions">
                    <button class="icon-btn" onclick="openCart()">
                        <i class="fas fa-shopping-bag"></i>
                        <span class="cart-count">0</span>
                    </button>
                </div>
            </div>
        </header>

        <div class="section" style="padding: 120px 40px 80px; max-width: 900px; margin: 0 auto;">
            <h1 class="section-title" style="margin-bottom: 40px;">Privacy Policy</h1>
            
            <div style="line-height: 1.8; color: #666;">
                <p style="margin-bottom: 20px;"><strong>Last Updated:</strong> October 2025</p>
                
                <h2 style="font-family: var(--font-heading); font-size: 24px; color: var(--charcoal); margin: 40px 0 20px;">Introduction</h2>
                <p style="margin-bottom: 20px;">IRIS & CO ("we," "our," or "us") is committed to protecting your privacy. This Privacy Policy explains how we collect, use, disclose, and safeguard your information when you visit our website or make a purchase from us.</p>
                
                <h2 style="font-family: var(--font-heading); font-size: 24px; color: var(--charcoal); margin: 40px 0 20px;">Information We Collect</h2>
                <p style="margin-bottom: 20px;">We collect information that you provide directly to us when you:</p>
                <ul style="margin-left: 30px; margin-bottom: 20px;">
                    <li>Create an account</li>
                    <li>Make a purchase</li>
                    <li>Subscribe to our newsletter</li>
                    <li>Contact customer service</li>
                    <li>Participate in surveys or promotions</li>
                </ul>
                
                <p style="margin-bottom: 20px;"><strong>Information collected includes:</strong></p>
                <ul style="margin-left: 30px; margin-bottom: 20px;">
                    <li>Name and contact information (email, phone, address)</li>
                    <li>Payment information (processed securely through Stripe/Razorpay)</li>
                    <li>Order history and preferences</li>
                    <li>Device and browsing information</li>
                </ul>
                
                <h2 style="font-family: var(--font-heading); font-size: 24px; color: var(--charcoal); margin: 40px 0 20px;">How We Use Your Information</h2>
                <ul style="margin-left: 30px; margin-bottom: 20px;">
                    <li>Process and fulfill your orders</li>
                    <li>Send order confirmations and shipping updates</li>
                    <li>Respond to your inquiries and provide customer support</li>
                    <li>Send promotional emails (you can opt-out anytime)</li>
                    <li>Improve our website and product offerings</li>
                    <li>Prevent fraud and enhance security</li>
                </ul>
                
                <h2 style="font-family: var(--font-heading); font-size: 24px; color: var(--charcoal); margin: 40px 0 20px;">Information Sharing</h2>
                <p style="margin-bottom: 20px;">We do not sell your personal information. We may share your information with:</p>
                <ul style="margin-left: 30px; margin-bottom: 20px;">
                    <li><strong>Service Providers:</strong> Payment processors, shipping partners, email service providers</li>
                    <li><strong>Legal Requirements:</strong> When required by law or to protect our rights</li>
                    <li><strong>Business Transfers:</strong> In connection with a merger, sale, or acquisition</li>
                </ul>
                
                <h2 style="font-family: var(--font-heading); font-size: 24px; color: var(--charcoal); margin: 40px 0 20px;">Data Security</h2>
                <p style="margin-bottom: 20px;">We implement industry-standard security measures to protect your information. All payment transactions are processed through secure, PCI-compliant payment gateways (Stripe and Razorpay). However, no method of transmission over the Internet is 100% secure.</p>
                
                <h2 style="font-family: var(--font-heading); font-size: 24px; color: var(--charcoal); margin: 40px 0 20px;">Your Rights</h2>
                <p style="margin-bottom: 20px;">You have the right to:</p>
                <ul style="margin-left: 30px; margin-bottom: 20px;">
                    <li>Access your personal information</li>
                    <li>Correct inaccurate information</li>
                    <li>Request deletion of your information</li>
                    <li>Opt-out of marketing communications</li>
                    <li>Object to processing of your information</li>
                </ul>
                
                <h2 style="font-family: var(--font-heading); font-size: 24px; color: var(--charcoal); margin: 40px 0 20px;">Cookies</h2>
                <p style="margin-bottom: 20px;">We use cookies and similar technologies to enhance your browsing experience, analyze site traffic, and personalize content. You can control cookies through your browser settings.</p>
                
                <h2 style="font-family: var(--font-heading); font-size: 24px; color: var(--charcoal); margin: 40px 0 20px;">International Transfers</h2>
                <p style="margin-bottom: 20px;">Your information may be transferred to and processed in countries other than your own. We ensure appropriate safeguards are in place for such transfers.</p>
                
                <h2 style="font-family: var(--font-heading); font-size: 24px; color: var(--charcoal); margin: 40px 0 20px;">Children's Privacy</h2>
                <p style="margin-bottom: 20px;">Our website is not intended for children under 13. We do not knowingly collect information from children.</p>
                
                <h2 style="font-family: var(--font-heading); font-size: 24px; color: var(--charcoal); margin: 40px 0 20px;">Changes to This Policy</h2>
                <p style="margin-bottom: 20px;">We may update this Privacy Policy from time to time. We will notify you of significant changes by posting the new policy on our website.</p>
                
                <h2 style="font-family: var(--font-heading); font-size: 24px; color: var(--charcoal); margin: 40px 0 20px;">Contact Us</h2>
                <p style="margin-bottom: 20px;">If you have questions about this Privacy Policy, please contact us at:</p>
                <p style="margin-bottom: 20px;">
                    <strong>IRIS & CO</strong><br>
                    Email: privacy@irisandco.com<br>
                    Phone: +1 (XXX) XXX-XXXX
                </p>
            </div>
        </div>

        <footer class="main-footer">
            <div class="footer-content">
                <div class="footer-section">
                    <h3>IRIS & CO</h3>
                    <p style="margin-top: 16px; color: rgba(255,255,255,0.7);">Effortless Elegance—Your Mood, Your Fit, Your Power.</p>
                </div>
                <div class="footer-section">
                    <h3>Shop</h3>
                    <ul>
                        <li><a href="/shop">All Kaftans</a></li>
                        <li><a href="/shop?collection=festival-fusion">Festival Fusion</a></li>
                        <li><a href="/shop?collection=resort-elegance">Resort Elegance</a></li>
                        <li><a href="/shop?collection=urban-chic">Urban Chic</a></li>
                    </ul>
                </div>
                <div class="footer-section">
                    <h3>Support</h3>
                    <ul>
                        <li><a href="/contact">Contact Us</a></li>
                        <li><a href="/shipping-policy">Shipping Info</a></li>
                        <li><a href="/refund-policy">Refund Policy</a></li>
                        <li><a href="/terms-conditions">Terms & Conditions</a></li>
                        <li><a href="/privacy-policy">Privacy Policy</a></li>
                    </ul>
                </div>
                <div class="footer-section">
                    <h3>Connect</h3>
                    <ul>
                        <li><a href="#"><i class="fab fa-instagram"></i> Instagram</a></li>
                        <li><a href="#"><i class="fab fa-facebook"></i> Facebook</a></li>
                        <li><a href="#"><i class="fab fa-pinterest"></i> Pinterest</a></li>
                    </ul>
                </div>
            </div>
            <div class="footer-bottom">
                <p>&copy; 2025 IRIS & CO. All rights reserved.</p>
            </div>
        </footer>

        <script src="/static/js/app.js"></script>
    </body>
    </html>
  `);
});

// Refund Policy
app.get('/refund-policy', (c) => {
  return c.html(`
    <!DOCTYPE html>
    <html lang="en">
    <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Refund Policy - IRIS & CO</title>
        <link href="https://fonts.googleapis.com/css2?family=Playfair+Display:wght@400;600;700&family=Inter:wght@300;400;500;600;700&display=swap" rel="stylesheet">
        <link href="https://cdn.jsdelivr.net/npm/@fortawesome/fontawesome-free@6.4.0/css/all.min.css" rel="stylesheet">
        <link href="/static/css/main.css" rel="stylesheet">
    </head>
    <body>
        <header class="main-header">
            <div class="header-container">
                <a href="/" class="logo">IRIS<span class="logo-fuchsia">&</span>CO</a>
                <nav class="main-nav">
                    <ul>
                        <li><a href="/shop">Shop All</a></li>
                        <li><a href="/#collections">Collections</a></li>
                        <li><a href="/about">Our Story</a></li>
                        <li><a href="/contact">Contact</a></li>
                    </ul>
                </nav>
                <div class="header-actions">
                    <button class="icon-btn" onclick="openCart()">
                        <i class="fas fa-shopping-bag"></i>
                        <span class="cart-count">0</span>
                    </button>
                </div>
            </div>
        </header>

        <div class="section" style="padding: 120px 40px 80px; max-width: 900px; margin: 0 auto;">
            <h1 class="section-title" style="margin-bottom: 40px;">Refund & Return Policy</h1>
            
            <div style="line-height: 1.8; color: #666;">
                <p style="margin-bottom: 20px;"><strong>Last Updated:</strong> October 2025</p>
                
                <h2 style="font-family: var(--font-heading); font-size: 24px; color: var(--charcoal); margin: 40px 0 20px;">30-Day Return Window</h2>
                <p style="margin-bottom: 20px;">At IRIS & CO, we want you to love your kaftan. If you're not completely satisfied, you may return your purchase within <strong>30 days</strong> of delivery for a full refund or exchange.</p>
                
                <h2 style="font-family: var(--font-heading); font-size: 24px; color: var(--charcoal); margin: 40px 0 20px;">Return Conditions</h2>
                <p style="margin-bottom: 20px;">To be eligible for a return, your item must be:</p>
                <ul style="margin-left: 30px; margin-bottom: 20px;">
                    <li>Unworn, unwashed, and in original condition</li>
                    <li>With all original tags attached</li>
                    <li>In original packaging (if applicable)</li>
                    <li>Accompanied by proof of purchase</li>
                </ul>
                
                <h2 style="font-family: var(--font-heading); font-size: 24px; color: var(--charcoal); margin: 40px 0 20px;">Non-Returnable Items</h2>
                <p style="margin-bottom: 20px;">The following items cannot be returned:</p>
                <ul style="margin-left: 30px; margin-bottom: 20px;">
                    <li>Items marked as "Final Sale"</li>
                    <li>Personalized or custom-made kaftans</li>
                    <li>Gift cards</li>
                    <li>Items damaged due to misuse</li>
                </ul>
                
                <h2 style="font-family: var(--font-heading); font-size: 24px; color: var(--charcoal); margin: 40px 0 20px;">How to Initiate a Return</h2>
                <p style="margin-bottom: 20px;"><strong>Step 1:</strong> Contact our customer service team at returns@irisandco.com or via our <a href="/contact" style="color: var(--fuchsia);">contact form</a>.</p>
                <p style="margin-bottom: 20px;"><strong>Step 2:</strong> Provide your order number and reason for return.</p>
                <p style="margin-bottom: 20px;"><strong>Step 3:</strong> Receive your return authorization and shipping instructions.</p>
                <p style="margin-bottom: 20px;"><strong>Step 4:</strong> Ship the item back to us using a trackable shipping method.</p>
                
                <h2 style="font-family: var(--font-heading); font-size: 24px; color: var(--charcoal); margin: 40px 0 20px;">Return Shipping</h2>
                <p style="margin-bottom: 20px;"><strong>Domestic Returns:</strong> Return shipping is free for US orders. We'll provide a prepaid return label.</p>
                <p style="margin-bottom: 20px;"><strong>International Returns:</strong> Customer is responsible for return shipping costs. We recommend using a trackable service.</p>
                
                <h2 style="font-family: var(--font-heading); font-size: 24px; color: var(--charcoal); margin: 40px 0 20px;">Refund Process</h2>
                <p style="margin-bottom: 20px;">Once we receive and inspect your return:</p>
                <ul style="margin-left: 30px; margin-bottom: 20px;">
                    <li>We'll send you an email confirmation</li>
                    <li>Refunds are processed within 5-7 business days</li>
                    <li>Refund will be issued to your original payment method</li>
                    <li>Please allow 5-10 business days for the refund to appear in your account</li>
                </ul>
                
                <h2 style="font-family: var(--font-heading); font-size: 24px; color: var(--charcoal); margin: 40px 0 20px;">Exchanges</h2>
                <p style="margin-bottom: 20px;">We offer free exchanges for size or color within 30 days of delivery. To exchange an item, follow the same return process and indicate your preferred replacement in your return request.</p>
                
                <h2 style="font-family: var(--font-heading); font-size: 24px; color: var(--charcoal); margin: 40px 0 20px;">Damaged or Defective Items</h2>
                <p style="margin-bottom: 20px;">If your item arrives damaged or defective:</p>
                <ul style="margin-left: 30px; margin-bottom: 20px;">
                    <li>Contact us within 7 days of delivery</li>
                    <li>Provide photos of the damage</li>
                    <li>We'll arrange a free return and send a replacement or issue a full refund</li>
                </ul>
                
                <h2 style="font-family: var(--font-heading); font-size: 24px; color: var(--charcoal); margin: 40px 0 20px;">Late or Missing Refunds</h2>
                <p style="margin-bottom: 20px;">If you haven't received your refund after 10 business days:</p>
                <ul style="margin-left: 30px; margin-bottom: 20px;">
                    <li>Check your bank account again</li>
                    <li>Contact your credit card company (processing may take time)</li>
                    <li>Contact your bank</li>
                    <li>If you've done all of this and still haven't received your refund, contact us at refunds@irisandco.com</li>
                </ul>
                
                <h2 style="font-family: var(--font-heading); font-size: 24px; color: var(--charcoal); margin: 40px 0 20px;">Contact Us</h2>
                <p style="margin-bottom: 20px;">For return or refund inquiries:</p>
                <p style="margin-bottom: 20px;">
                    <strong>IRIS & CO Customer Service</strong><br>
                    Email: returns@irisandco.com<br>
                    Phone: +1 (XXX) XXX-XXXX<br>
                    Hours: Monday-Friday, 9AM-6PM EST
                </p>
            </div>
        </div>

        <footer class="main-footer">
            <div class="footer-content">
                <div class="footer-section">
                    <h3>IRIS & CO</h3>
                    <p style="margin-top: 16px; color: rgba(255,255,255,0.7);">Effortless Elegance—Your Mood, Your Fit, Your Power.</p>
                </div>
                <div class="footer-section">
                    <h3>Shop</h3>
                    <ul>
                        <li><a href="/shop">All Kaftans</a></li>
                        <li><a href="/shop?collection=festival-fusion">Festival Fusion</a></li>
                        <li><a href="/shop?collection=resort-elegance">Resort Elegance</a></li>
                    </ul>
                </div>
                <div class="footer-section">
                    <h3>Support</h3>
                    <ul>
                        <li><a href="/contact">Contact Us</a></li>
                        <li><a href="/shipping-policy">Shipping Info</a></li>
                        <li><a href="/refund-policy">Refund Policy</a></li>
                        <li><a href="/privacy-policy">Privacy Policy</a></li>
                    </ul>
                </div>
                <div class="footer-section">
                    <h3>Connect</h3>
                    <ul>
                        <li><a href="#"><i class="fab fa-instagram"></i> Instagram</a></li>
                        <li><a href="#"><i class="fab fa-facebook"></i> Facebook</a></li>
                    </ul>
                </div>
            </div>
            <div class="footer-bottom">
                <p>&copy; 2025 IRIS & CO. All rights reserved.</p>
            </div>
        </footer>

        <script src="/static/js/app.js"></script>
    </body>
    </html>
  `);
});

// Contact Page
app.get('/contact', (c) => {
  return c.html(`
    <!DOCTYPE html>
    <html lang="en">
    <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Contact Us - IRIS & CO</title>
        <link href="https://fonts.googleapis.com/css2?family=Playfair+Display:wght@400;600;700&family=Inter:wght@300;400;500;600;700&display=swap" rel="stylesheet">
        <link href="https://cdn.jsdelivr.net/npm/@fortawesome/fontawesome-free@6.4.0/css/all.min.css" rel="stylesheet">
        <link href="/static/css/main.css" rel="stylesheet">
    </head>
    <body>
        <header class="main-header">
            <div class="header-container">
                <a href="/" class="logo">IRIS<span class="logo-fuchsia">&</span>CO</a>
                <nav class="main-nav">
                    <ul>
                        <li><a href="/shop">Shop All</a></li>
                        <li><a href="/#collections">Collections</a></li>
                        <li><a href="/about">Our Story</a></li>
                        <li><a href="/contact">Contact</a></li>
                    </ul>
                </nav>
                <div class="header-actions">
                    <button class="icon-btn" onclick="openCart()">
                        <i class="fas fa-shopping-bag"></i>
                        <span class="cart-count">0</span>
                    </button>
                </div>
            </div>
        </header>

        <div class="section" style="padding: 120px 40px 80px;">
            <h1 class="section-title" style="margin-bottom: 60px;">Get In Touch</h1>
            
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 80px; max-width: 1200px; margin: 0 auto;">
                <!-- Contact Form -->
                <div>
                    <h2 style="font-family: var(--font-heading); font-size: 28px; margin-bottom: 24px;">Send Us a Message</h2>
                    <form style="display: flex; flex-direction: column; gap: 20px;">
                        <div>
                            <label style="display: block; margin-bottom: 8px; font-weight: 600; color: var(--charcoal);">Name</label>
                            <input type="text" required style="width: 100%; padding: 14px; border: 1px solid #ddd; border-radius: 4px; font-size: 16px;">
                        </div>
                        <div>
                            <label style="display: block; margin-bottom: 8px; font-weight: 600; color: var(--charcoal);">Email</label>
                            <input type="email" required style="width: 100%; padding: 14px; border: 1px solid #ddd; border-radius: 4px; font-size: 16px;">
                        </div>
                        <div>
                            <label style="display: block; margin-bottom: 8px; font-weight: 600; color: var(--charcoal);">Subject</label>
                            <input type="text" required style="width: 100%; padding: 14px; border: 1px solid #ddd; border-radius: 4px; font-size: 16px;">
                        </div>
                        <div>
                            <label style="display: block; margin-bottom: 8px; font-weight: 600; color: var(--charcoal);">Message</label>
                            <textarea required rows="6" style="width: 100%; padding: 14px; border: 1px solid #ddd; border-radius: 4px; font-size: 16px; resize: vertical;"></textarea>
                        </div>
                        <button type="submit" class="btn btn-primary" style="width: 100%; margin-top: 10px;">Send Message</button>
                    </form>
                </div>

                <!-- Contact Information -->
                <div>
                    <h2 style="font-family: var(--font-heading); font-size: 28px; margin-bottom: 24px;">Contact Information</h2>
                    
                    <div style="margin-bottom: 40px;">
                        <div style="display: flex; align-items: start; gap: 20px; margin-bottom: 30px;">
                            <i class="fas fa-envelope" style="font-size: 24px; color: var(--fuchsia); margin-top: 4px;"></i>
                            <div>
                                <h3 style="font-weight: 600; margin-bottom: 8px; color: var(--charcoal);">Email</h3>
                                <p style="color: #666;">hello@irisandco.com</p>
                                <p style="color: #666;">support@irisandco.com</p>
                            </div>
                        </div>

                        <div style="display: flex; align-items: start; gap: 20px; margin-bottom: 30px;">
                            <i class="fas fa-phone" style="font-size: 24px; color: var(--sea-green); margin-top: 4px;"></i>
                            <div>
                                <h3 style="font-weight: 600; margin-bottom: 8px; color: var(--charcoal);">Phone</h3>
                                <p style="color: #666;">+1 (XXX) XXX-XXXX</p>
                                <p style="color: #999; font-size: 14px;">Mon-Fri, 9AM-6PM EST</p>
                            </div>
                        </div>

                        <div style="display: flex; align-items: start; gap: 20px; margin-bottom: 30px;">
                            <i class="fas fa-map-marker-alt" style="font-size: 24px; color: var(--fuchsia); margin-top: 4px;"></i>
                            <div>
                                <h3 style="font-weight: 600; margin-bottom: 8px; color: var(--charcoal);">Address</h3>
                                <p style="color: #666;">
                                    IRIS & CO<br>
                                    [Your Business Address]<br>
                                    [City, State, ZIP]
                                </p>
                            </div>
                        </div>

                        <div style="display: flex; align-items: start; gap: 20px;">
                            <i class="fas fa-clock" style="font-size: 24px; color: var(--sea-green); margin-top: 4px;"></i>
                            <div>
                                <h3 style="font-weight: 600; margin-bottom: 8px; color: var(--charcoal);">Business Hours</h3>
                                <p style="color: #666;">
                                    Monday - Friday: 9:00 AM - 6:00 PM EST<br>
                                    Saturday: 10:00 AM - 4:00 PM EST<br>
                                    Sunday: Closed
                                </p>
                            </div>
                        </div>
                    </div>

                    <div style="margin-top: 50px;">
                        <h3 style="font-weight: 600; margin-bottom: 16px; color: var(--charcoal);">Follow Us</h3>
                        <div style="display: flex; gap: 16px;">
                            <a href="#" style="width: 44px; height: 44px; border-radius: 50%; background: var(--fuchsia); color: white; display: flex; align-items: center; justify-content: center; text-decoration: none; font-size: 20px;">
                                <i class="fab fa-instagram"></i>
                            </a>
                            <a href="#" style="width: 44px; height: 44px; border-radius: 50%; background: var(--sea-green); color: white; display: flex; align-items: center; justify-content: center; text-decoration: none; font-size: 20px;">
                                <i class="fab fa-facebook"></i>
                            </a>
                            <a href="#" style="width: 44px; height: 44px; border-radius: 50%; background: var(--fuchsia); color: white; display: flex; align-items: center; justify-content: center; text-decoration: none; font-size: 20px;">
                                <i class="fab fa-pinterest"></i>
                            </a>
                        </div>
                    </div>
                </div>
            </div>

            <!-- FAQ Section -->
            <div style="max-width: 900px; margin: 100px auto 0;">
                <h2 class="section-title" style="margin-bottom: 40px;">Frequently Asked Questions</h2>
                <div style="display: grid; gap: 30px;">
                    <div>
                        <h3 style="font-size: 20px; margin-bottom: 12px; color: var(--charcoal);">How long does shipping take?</h3>
                        <p style="color: #666; line-height: 1.8;">Domestic orders typically arrive within 3-5 business days. International shipping takes 7-14 business days depending on location.</p>
                    </div>
                    <div>
                        <h3 style="font-size: 20px; margin-bottom: 12px; color: var(--charcoal);">What is your return policy?</h3>
                        <p style="color: #666; line-height: 1.8;">We offer 30-day returns for unworn items with tags attached. See our <a href="/refund-policy" style="color: var(--fuchsia);">Refund Policy</a> for details.</p>
                    </div>
                    <div>
                        <h3 style="font-size: 20px; margin-bottom: 12px; color: var(--charcoal);">How do I track my order?</h3>
                        <p style="color: #666; line-height: 1.8;">You'll receive a tracking number via email once your order ships. You can also track your order in your account dashboard.</p>
                    </div>
                    <div>
                        <h3 style="font-size: 20px; margin-bottom: 12px; color: var(--charcoal);">Do you offer international shipping?</h3>
                        <p style="color: #666; line-height: 1.8;">Yes! We ship globally to over 50 countries. Shipping costs and delivery times vary by destination.</p>
                    </div>
                </div>
            </div>
        </div>

        <footer class="main-footer">
            <div class="footer-content">
                <div class="footer-section">
                    <h3>IRIS & CO</h3>
                    <p style="margin-top: 16px; color: rgba(255,255,255,0.7);">Effortless Elegance—Your Mood, Your Fit, Your Power.</p>
                </div>
                <div class="footer-section">
                    <h3>Shop</h3>
                    <ul>
                        <li><a href="/shop">All Kaftans</a></li>
                        <li><a href="/shop?collection=festival-fusion">Festival Fusion</a></li>
                    </ul>
                </div>
                <div class="footer-section">
                    <h3>Support</h3>
                    <ul>
                        <li><a href="/contact">Contact Us</a></li>
                        <li><a href="/shipping-policy">Shipping Info</a></li>
                        <li><a href="/refund-policy">Refund Policy</a></li>
                    </ul>
                </div>
                <div class="footer-section">
                    <h3>Connect</h3>
                    <ul>
                        <li><a href="#"><i class="fab fa-instagram"></i> Instagram</a></li>
                        <li><a href="#"><i class="fab fa-facebook"></i> Facebook</a></li>
                    </ul>
                </div>
            </div>
            <div class="footer-bottom">
                <p>&copy; 2025 IRIS & CO. All rights reserved.</p>
            </div>
        </footer>

        <script src="/static/js/app.js"></script>
    </body>
    </html>
  `);
});

export default app;
