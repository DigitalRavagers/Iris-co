# IRIS & CO. - Deployment Guide

This guide walks you through deploying IRIS & CO. e-commerce platform to Cloudflare Pages in production.

---

## 📋 Pre-Deployment Checklist

- [ ] Cloudflare account created
- [ ] Custom domain ready (if applicable)
- [ ] Stripe account setup
- [ ] Razorpay account setup (for India/Middle East)
- [ ] Product images finalized
- [ ] Brand assets ready (logo, favicon, og-image)

---

## 🔐 Step 1: Setup Cloudflare Authentication

**CRITICAL: This must be done first**

```bash
# In the sandbox or your local machine
setup_cloudflare_api_key
```

If this fails, manually:
1. Go to Cloudflare Dashboard → My Profile → API Tokens
2. Create API Token with "Edit Cloudflare Workers" permissions
3. Go to Deploy tab in your workspace
4. Add the API key

Verify authentication:
```bash
npx wrangler whoami
```

---

## 🗄️ Step 2: Create Production Database

```bash
# Create production D1 database
npx wrangler d1 create webapp-production
```

**IMPORTANT**: Copy the `database_id` from the output.

Example output:
```
Created database webapp-production
database_id: a1b2c3d4-e5f6-g7h8-i9j0-k1l2m3n4o5p6
```

Update `wrangler.jsonc`:
```jsonc
{
  "d1_databases": [
    {
      "binding": "DB",
      "database_name": "webapp-production",
      "database_id": "a1b2c3d4-e5f6-g7h8-i9j0-k1l2m3n4o5p6"  // ← Your ID here
    }
  ]
}
```

---

## 🚀 Step 3: Apply Production Migrations

```bash
# Apply database schema to production
npm run db:migrate:prod
```

This creates all tables in your production D1 database.

---

## 📦 Step 4: Seed Production Data (Optional)

**WARNING**: Only seed production if you want the demo products.

```bash
# Seed production database
wrangler d1 execute webapp-production --file=./seed.sql
```

**For real products**: Skip this step and add products via admin dashboard after launch.

---

## 🌐 Step 5: Create Cloudflare Pages Project

```bash
npx wrangler pages project create iris-co \
  --production-branch main \
  --compatibility-date 2025-10-19
```

**Alternative Project Name**: If `iris-co` is taken, use:
- `iris-co-shop`
- `irisandco`
- `iris-company`

Update `wrangler.jsonc` and `package.json` with chosen name.

---

## 🏗️ Step 6: Build and Deploy

```bash
# Build production bundle
npm run build

# Deploy to Cloudflare Pages
npx wrangler pages deploy dist --project-name iris-co
```

You'll receive two URLs:
- **Production**: `https://random-id.iris-co.pages.dev`
- **Branch**: `https://main.iris-co.pages.dev`

---

## 🔑 Step 7: Set Environment Variables

```bash
# Stripe API keys
npx wrangler pages secret put STRIPE_SECRET_KEY --project-name iris-co
# When prompted, paste your Stripe secret key

# Razorpay credentials
npx wrangler pages secret put RAZORPAY_KEY_ID --project-name iris-co
npx wrangler pages secret put RAZORPAY_KEY_SECRET --project-name iris-co
```

To get these keys:

### Stripe
1. Go to https://dashboard.stripe.com/apikeys
2. Copy "Secret key" (starts with `sk_live_` or `sk_test_`)

### Razorpay
1. Go to https://dashboard.razorpay.com/app/keys
2. Copy "Key ID" (starts with `rzp_live_` or `rzp_test_`)
3. Copy "Key Secret"

---

## 🌍 Step 8: Custom Domain (Optional)

### Add Custom Domain

```bash
npx wrangler pages domain add yourdomain.com --project-name iris-co
```

### DNS Configuration

1. Go to your domain registrar (GoDaddy, Namecheap, etc.)
2. Add these DNS records:

```
Type: CNAME
Name: @ (or yourdomain.com)
Value: iris-co.pages.dev
TTL: Auto
```

```
Type: CNAME
Name: www
Value: iris-co.pages.dev
TTL: Auto
```

**Cloudflare DNS** (if domain is on Cloudflare):
1. Go to Cloudflare Dashboard → Your Domain → DNS
2. Add records above
3. Enable "Proxied" (orange cloud icon)

### SSL Certificate

SSL is **automatic** with Cloudflare Pages. Wait 5-10 minutes for propagation.

---

## ✅ Step 9: Verify Deployment

### Test Production URLs

```bash
# Test homepage
curl https://iris-co.pages.dev

# Test API
curl https://iris-co.pages.dev/api/products | jq '.data | length'

# Test collections
curl https://iris-co.pages.dev/api/collections
```

### Check Logs

```bash
# View deployment logs
npx wrangler pages deployment list --project-name iris-co

# View realtime logs
npx wrangler pages deployment tail --project-name iris-co
```

---

## 🔄 Step 10: Continuous Deployment

### Option A: GitHub Integration

1. Go to Cloudflare Dashboard → Pages → iris-co
2. Click "Settings" → "Builds & deployments"
3. Connect to GitHub repository
4. Set build command: `npm run build`
5. Set output directory: `dist`

**Auto-deploy on push to main branch**.

### Option B: Manual Deployment

```bash
# Every time you want to deploy
npm run build
npx wrangler pages deploy dist --project-name iris-co
```

---

## 📊 Post-Deployment Tasks

### 1. Update Meta Information

```bash
meta_info(action="write", key="cloudflare_project_name", value="iris-co")
```

### 2. Test Payment Gateways

- Test Stripe checkout with test card: `4242 4242 4242 4242`
- Test Razorpay with test credentials

### 3. Setup Analytics

```bash
# Enable Web Analytics in Cloudflare Dashboard
# Pages → iris-co → Analytics → Enable
```

### 4. Configure Notifications

1. Go to Cloudflare Dashboard
2. Set up email alerts for:
   - Deployment failures
   - High error rates
   - Traffic spikes

### 5. SEO Configuration

Update these in `src/index.tsx`:
```typescript
const baseUrl = 'https://yourdomain.com'; // ← Update this
```

Update `src/lib/seo.ts`:
```typescript
const baseUrl = 'https://yourdomain.com'; // ← Update this
```

Submit sitemap to Google Search Console:
```
https://yourdomain.com/sitemap.xml
```

---

## 🛠️ Troubleshooting

### Error: "Database not found"

```bash
# Check database ID
npx wrangler d1 list

# Update wrangler.jsonc with correct ID
# Redeploy
npm run deploy:prod
```

### Error: "Environment variable not set"

```bash
# List secrets
npx wrangler pages secret list --project-name iris-co

# Re-add missing secrets
npx wrangler pages secret put SECRET_NAME --project-name iris-co
```

### Deployment Fails

```bash
# Check build locally
npm run build

# Check for errors
npm run preview

# Redeploy
npm run deploy:prod
```

### 404 on Custom Domain

- Wait 10-15 minutes for DNS propagation
- Check DNS records are correct
- Ensure domain is verified in Cloudflare

---

## 🔄 Rolling Back

### Rollback to Previous Deployment

```bash
# List deployments
npx wrangler pages deployment list --project-name iris-co

# Rollback to specific deployment
npx wrangler pages deployment rollback <deployment-id> --project-name iris-co
```

---

## 📈 Monitoring

### Cloudflare Analytics

- **Traffic**: Dashboard → Pages → iris-co → Analytics
- **Errors**: Check "Error Analytics" tab
- **Performance**: Check "Core Web Vitals"

### Custom Monitoring

Integrate with:
- **Sentry** for error tracking
- **LogFlare** for log aggregation
- **Google Analytics** for user behavior

---

## 🔐 Security Checklist

- [ ] All API secrets stored as Cloudflare secrets (not in code)
- [ ] `.env` and `.dev.vars` in `.gitignore`
- [ ] CORS properly configured
- [ ] Rate limiting enabled (Cloudflare WAF)
- [ ] SSL/HTTPS enforced
- [ ] Admin routes protected

---

## 📝 Maintenance

### Database Backups

```bash
# Export production database
npx wrangler d1 export webapp-production > backup.sql
```

### Regular Updates

```bash
# Update dependencies
npm update

# Rebuild and redeploy
npm run deploy:prod
```

---

## 🆘 Support

If deployment fails:
1. Check build logs: `npm run build`
2. Test locally: `npm run dev:d1`
3. Verify Cloudflare authentication
4. Review error logs: `npx wrangler pages deployment tail`

---

**Deployment Time**: ~30 minutes (first time)
**Subsequent Deploys**: ~5 minutes

Good luck with your launch! 🚀
