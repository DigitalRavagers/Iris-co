import type { ProductWithImages } from '../types/schema';

// ============================================
// STRUCTURED DATA (Schema.org JSON-LD)
// ============================================

export function generateProductSchema(product: ProductWithImages, baseUrl: string) {
  return {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: product.name,
    description: product.description,
    image: product.images.map(img => img.url),
    sku: product.sku,
    brand: {
      '@type': 'Brand',
      name: 'IRIS & CO'
    },
    offers: {
      '@type': 'Offer',
      url: `${baseUrl}/shop/${product.slug}`,
      priceCurrency: product.currency,
      price: product.price,
      availability: product.stock_quantity > 0 ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
      priceValidUntil: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0]
    }
  };
}

export function generateOrganizationSchema(baseUrl: string) {
  return {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: 'IRIS & CO',
    url: baseUrl,
    logo: `${baseUrl}/logo.png`,
    description: 'Effortless Elegance - Premium adjustable kaftans for the modern woman',
    sameAs: [
      'https://www.instagram.com/irisandco',
      'https://www.facebook.com/irisandco'
    ]
  };
}

export function generateBreadcrumbSchema(items: { name: string; url: string }[]) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      item: item.url
    }))
  };
}

// ============================================
// META TAGS
// ============================================

export function generateMetaTags(options: {
  title: string;
  description: string;
  keywords?: string;
  image?: string;
  url: string;
  type?: string;
}) {
  const {
    title,
    description,
    keywords,
    image = '/og-image.jpg',
    url,
    type = 'website'
  } = options;

  return `
    <title>${title}</title>
    <meta name="description" content="${description}" />
    ${keywords ? `<meta name="keywords" content="${keywords}" />` : ''}
    
    <!-- Open Graph / Facebook -->
    <meta property="og:type" content="${type}" />
    <meta property="og:url" content="${url}" />
    <meta property="og:title" content="${title}" />
    <meta property="og:description" content="${description}" />
    <meta property="og:image" content="${image}" />
    
    <!-- Twitter -->
    <meta property="twitter:card" content="summary_large_image" />
    <meta property="twitter:url" content="${url}" />
    <meta property="twitter:title" content="${title}" />
    <meta property="twitter:description" content="${description}" />
    <meta property="twitter:image" content="${image}" />
    
    <!-- Canonical -->
    <link rel="canonical" href="${url}" />
  `;
}

// ============================================
// SITEMAP GENERATION
// ============================================

export function generateSitemap(products: ProductWithImages[], baseUrl: string): string {
  const urls = [
    { loc: baseUrl, priority: 1.0, changefreq: 'daily' },
    { loc: `${baseUrl}/shop`, priority: 0.9, changefreq: 'daily' },
    { loc: `${baseUrl}/about`, priority: 0.7, changefreq: 'monthly' },
    { loc: `${baseUrl}/contact`, priority: 0.6, changefreq: 'monthly' },
    ...products.map(p => ({
      loc: `${baseUrl}/shop/${p.slug}`,
      priority: 0.8,
      changefreq: 'weekly' as const,
      lastmod: p.updated_at
    }))
  ];

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map(url => `  <url>
    <loc>${url.loc}</loc>
    <priority>${url.priority}</priority>
    <changefreq>${url.changefreq}</changefreq>
    ${url.lastmod ? `<lastmod>${url.lastmod}</lastmod>` : ''}
  </url>`).join('\n')}
</urlset>`;
}
