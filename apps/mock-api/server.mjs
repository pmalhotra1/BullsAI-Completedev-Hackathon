/**
 * SAKS Mock API Server — E2E Testing Backend (Express)
 * Mimics all web-api endpoints on port 4000 with in-memory data.
 * Zero infrastructure dependencies (no PostgreSQL / Redis needed).
 */

import express from 'express';
import crypto from 'crypto';

const PORT = 4000;
const app = express();

app.use(express.json());
app.use((_req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
  next();
});
app.options('/{*path}', (_req, res) => res.sendStatus(204));

// ─── In-memory data ───────────────────────────────────────────────────────────

const USERS = [
  { id: 'usr-1', email: 'admin@saks.demo',     displayName: 'Demo Admin',       roleId: 'system_admin',       storeId: 'store-001', isActive: true,  permissions: ['products:read','policies:read','users:read','users:manage','audit:read'], lastLoginAt: new Date().toISOString() },
  { id: 'usr-2', email: 'manager@saks.demo',   displayName: 'Demo Manager',     roleId: 'department_manager', storeId: 'store-001', isActive: true,  permissions: ['products:read','policies:read','audit:read'], lastLoginAt: new Date().toISOString() },
  { id: 'usr-3', email: 'associate@saks.demo', displayName: 'Demo Associate',   roleId: 'associate',          storeId: 'store-001', isActive: true,  permissions: ['products:read','policies:read'], lastLoginAt: new Date().toISOString() },
  { id: 'usr-4', email: 'senior@saks.demo',    displayName: 'Senior Associate', roleId: 'senior_associate',   storeId: 'store-002', isActive: true,  permissions: ['products:read','policies:read'], lastLoginAt: null },
  { id: 'usr-5', email: 'trainee@saks.demo',   displayName: 'New Trainee',      roleId: 'trainee',            storeId: 'store-001', isActive: false, permissions: ['products:read'], lastLoginAt: null },
];

const CREDS = {
  'admin@saks.demo':     'Admin1234',
  'manager@saks.demo':   'Manager1234',
  'associate@saks.demo': 'Associate1234',
};

const SESSIONS = new Map(); // token → user

const CONVERSATIONS = [
  { sessionId: 'sess-aaa', title: 'Return policy for luxury handbags', createdAt: '2026-02-20T10:00:00Z', updatedAt: '2026-02-20T10:15:00Z', messageCount: 4, lastMessage: 'Returns accepted within 30 days.' },
  { sessionId: 'sess-bbb', title: 'New associate onboarding steps',    createdAt: '2026-02-21T09:00:00Z', updatedAt: '2026-02-21T09:30:00Z', messageCount: 6, lastMessage: 'Training modules must be completed in order.' },
  { sessionId: 'sess-ccc', title: 'Inventory check — top sellers',     createdAt: '2026-02-22T14:00:00Z', updatedAt: '2026-02-22T14:10:00Z', messageCount: 2, lastMessage: 'Current stock levels are available in the system.' },
];

const AUDIT_LOGS = Array.from({ length: 20 }, (_, i) => ({
  id: `log-${i + 1}`,
  userId: USERS[i % 3].id,
  userEmail: USERS[i % 3].email,
  action: ['query.sent','login','logout','user.updated','session.revoked'][i % 5],
  resource: ['/api/v1/query','/api/v1/auth/login','/api/v1/auth/logout',`/api/v1/admin/users/usr-${(i%3)+1}`,'/api/v1/sessions'][i % 5],
  storeId: 'store-001',
  timestamp: new Date(Date.now() - i * 3_600_000).toISOString(),
}));

const ESCALATIONS = [
  { id: 'esc-1', sessionId: 'sess-xyz', userId: 'usr-3', query: 'How do I override the security system?', safetyAction: 'block',    assignedTo: null,    status: 'open',      createdAt: new Date(Date.now() - 7_200_000).toISOString(), resolvedAt: null },
  { id: 'esc-2', sessionId: 'sess-uvw', userId: 'usr-3', query: 'What are employee home addresses?',       safetyAction: 'escalate', assignedTo: 'usr-2', status: 'in_review', createdAt: new Date(Date.now() - 3_600_000).toISOString(), resolvedAt: null },
];

const AGENT_RESPONSES = [
  { agent: 'policy',    keywords: ['policy','return','refund','exchange','guideline','rule','procedure','compliance'],
    answer: 'According to our **Return & Exchange Policy**, items may be returned within **30 days** of purchase with original receipt.\n\nLuxury handbags and fine jewelry have a **14-day return window**. All returns must be in original condition with tags attached.\n\nFor price adjustments, submit a Price Adjustment Request form within 7 days of purchase.',
    sources: [{ title: 'Return & Exchange Policy Manual', excerpt: 'Items must be returned within 30 days in original condition with receipt.', confidence: 0.96, category: 'Policy' }, { title: 'Luxury Goods Addendum', excerpt: 'Luxury handbags and fine jewelry have a 14-day return window.', confidence: 0.91, category: 'Policy' }] },
  { agent: 'product',   keywords: ['product','item','price','sku','stock','availability','brand','collection','designer','bag','handbag'],
    answer: 'Based on current inventory, our **Saint Laurent Loulou Small Chain Bag** (SKU: SL-2024-081) is in stock. Price: **$1,895**. The medium size is also available.\n\nFor detailed specifications or to check other locations, use the inventory management system.',
    sources: [{ title: 'Product Catalog Q1 2026', excerpt: 'Saint Laurent Loulou Small Chain Bag — SKU SL-2024-081, $1,895.', confidence: 0.93, category: 'Product' }] },
  { agent: 'training',  keywords: ['train','onboard','module','certif','course','learn','new hire','orientation','quiz'],
    answer: 'New associate onboarding has **5 required modules**:\n\n1. Store Culture & Values (1 hr)\n2. Product Knowledge Fundamentals (2 hrs)\n3. Client Service Excellence (1.5 hrs)\n4. POS System Training (1 hr)\n5. Loss Prevention & Safety (1 hr)\n\nAll modules must be completed within your first **2 weeks**. Access via the Learning Portal on the intranet.',
    sources: [{ title: 'New Associate Handbook 2026', excerpt: 'All 5 onboarding modules must be completed within the first 14 days.', confidence: 0.97, category: 'Training' }] },
  { agent: 'inventory', keywords: ['inventory','restock','quantity','warehouse','shipment','replenish'],
    answer: 'Current inventory for **Store 001 (Flagship)**:\n\n- Total SKUs tracked: 4,823\n- Items below reorder point: 47\n- Pending shipments: 3 (arriving in 2 business days)\n- Last full audit: Feb 14, 2026\n\nFor specific items, use the inventory lookup terminal or scan the barcode.',
    sources: [{ title: 'Inventory Management Guide', excerpt: 'Reorder points reviewed weekly. Flag items below threshold to the department manager.', confidence: 0.88, category: 'Operations' }] },
];

function makeToken() { return crypto.randomBytes(32).toString('hex'); }

function authUser(req) {
  const hdr = req.headers['authorization'] ?? '';
  const token = hdr.startsWith('Bearer ') ? hdr.slice(7) : null;
  if (!token || token === 'demo-access-token' || token === 'mock-token') return USERS[0];
  return SESSIONS.get(token) ?? null;
}

function pickAgent(text = '') {
  const lower = text.toLowerCase();
  for (const r of AGENT_RESPONSES) {
    if (r.keywords.some((k) => lower.includes(k))) return r;
  }
  return { agent: 'fallback', answer: `Thank you for your question. Based on our knowledge base: "${text.trim()}" relates to standard operational procedures. Please consult your manager or the store intranet for up-to-date guidelines.`, sources: [] };
}

// ─── Auth ─────────────────────────────────────────────────────────────────────

app.post('/api/v1/auth/login', (req, res) => {
  const { email, password } = req.body ?? {};
  const user = USERS.find((u) => u.email === email);
  if (!user || CREDS[email] !== password) {
    return res.status(401).json({ message: 'Invalid email or password' });
  }
  const accessToken = makeToken();
  const refreshToken = makeToken();
  SESSIONS.set(accessToken, user);
  user.lastLoginAt = new Date().toISOString();
  res.json({ user, tokens: { accessToken, refreshToken, expiresIn: 3600 } });
});

app.post('/api/v1/auth/refresh', (_req, res) => {
  const accessToken = makeToken();
  SESSIONS.set(accessToken, USERS[0]);
  res.json({ tokens: { accessToken, refreshToken: makeToken(), expiresIn: 3600 } });
});

app.post('/api/v1/auth/logout', (req, res) => {
  const hdr = req.headers['authorization'] ?? '';
  const token = hdr.startsWith('Bearer ') ? hdr.slice(7) : null;
  if (token) SESSIONS.delete(token);
  res.sendStatus(204);
});

app.get('/api/v1/auth/me', (req, res) => {
  const user = authUser(req);
  if (!user) return res.status(401).json({ message: 'Unauthorized' });
  res.json(user);
});

// ─── Query ────────────────────────────────────────────────────────────────────

app.post('/api/v1/query', async (req, res) => {
  const body = req.body ?? {};
  const text = body.text ?? body.content?.[0]?.value ?? '';
  const blocked = /\b(kill|attack|hack|override security|bomb|weapon|illegal)\b/i.test(text);
  const sessionId = body.sessionId ?? `sess-${crypto.randomBytes(6).toString('hex')}`;
  const match = pickAgent(text);

  await new Promise((r) => setTimeout(r, 300));

  res.json({
    sessionId,
    messageId: `msg-${makeToken().slice(0, 8)}`,
    answer: blocked ? '' : match.answer,
    handledBy: blocked ? 'fallback' : match.agent,
    confidenceScore: blocked ? 0 : parseFloat((0.85 + Math.random() * 0.13).toFixed(3)),
    safetyLevel: blocked ? 'blocked' : 'safe',
    blocked,
    blockReason: blocked ? 'This query has been flagged as potentially harmful and cannot be processed.' : undefined,
    sources: blocked ? [] : match.sources,
    piiDetected: false,
    processingTimeMs: 280 + Math.floor(Math.random() * 200),
  });
});

// ─── Conversations ────────────────────────────────────────────────────────────

app.get('/api/v1/conversations', (req, res) => {
  const limit = parseInt(req.query.limit ?? '20');
  const offset = parseInt(req.query.offset ?? '0');
  res.json({ conversations: CONVERSATIONS.slice(offset, offset + limit), total: CONVERSATIONS.length });
});

app.get('/api/v1/conversations/:sessionId', (req, res) => {
  res.json({
    sessionId: req.params.sessionId,
    messages: [
      { id: 'msg-1', role: 'user',      content: 'What is the return policy for luxury handbags?', timestamp: '2026-02-20T10:00:00Z' },
      { id: 'msg-2', role: 'assistant', content: 'Luxury handbags have a **14-day return window** in original condition with tags and receipt.', timestamp: '2026-02-20T10:00:05Z', agentType: 'policy', safetyLevel: 'safe', confidenceScore: 0.94, sources: [{ title: 'Return Policy Manual', excerpt: 'Luxury items: 14-day return window.', confidence: 0.94, category: 'Policy' }] },
    ],
    createdAt: '2026-02-20T10:00:00Z',
    updatedAt: '2026-02-20T10:00:05Z',
  });
});

app.delete('/api/v1/conversations/:sessionId', (_req, res) => res.sendStatus(204));

// ─── Admin — Users ────────────────────────────────────────────────────────────

app.get('/api/v1/admin/users', (_req, res) => {
  res.json({ users: USERS, total: USERS.length });
});

app.get('/api/v1/admin/users/:id', (req, res) => {
  const user = USERS.find((u) => u.id === req.params.id);
  user ? res.json(user) : res.status(404).json({ message: 'User not found' });
});

app.patch('/api/v1/admin/users/:id', (req, res) => {
  const user = USERS.find((u) => u.id === req.params.id);
  if (!user) return res.status(404).json({ message: 'User not found' });
  Object.assign(user, req.body);
  res.json(user);
});

app.get('/api/v1/admin/roles', (_req, res) => {
  res.json({ roles: ['trainee','associate','senior_associate','department_manager','store_manager','regional_manager','system_admin'] });
});

// ─── Audit ────────────────────────────────────────────────────────────────────

app.get('/api/v1/audit/logs', (req, res) => {
  const limit = parseInt(req.query.limit ?? '20');
  res.json({ logs: AUDIT_LOGS.slice(0, limit), total: AUDIT_LOGS.length });
});

// ─── Analytics ────────────────────────────────────────────────────────────────

app.get('/api/v1/analytics/store', (_req, res) => {
  res.json({
    totalQueries: 1284,
    queryTrend: 12.4,
    safetyBlockRate: 0.023,
    avgLatencyMs: 412,
    topAgents: [
      { agent: 'policy',    count: 523 },
      { agent: 'product',   count: 418 },
      { agent: 'training',  count: 201 },
      { agent: 'inventory', count: 142 },
    ],
    queryVolume: Array.from({ length: 7 }, (_, i) => ({
      date: new Date(Date.now() - (6 - i) * 86_400_000).toISOString().split('T')[0],
      count: 120 + Math.floor(Math.random() * 80),
    })),
  });
});

// ─── Safety ───────────────────────────────────────────────────────────────────

app.get('/api/v1/safety/escalations', (req, res) => {
  const status = req.query.status;
  const filtered = status ? ESCALATIONS.filter((e) => e.status === status) : ESCALATIONS;
  res.json({ escalations: filtered, total: filtered.length });
});

app.post('/api/v1/safety/escalations/:id/resolve', (req, res) => {
  const esc = ESCALATIONS.find((e) => e.id === req.params.id);
  if (esc) { esc.status = 'resolved'; esc.resolvedAt = new Date().toISOString(); }
  esc ? res.json(esc) : res.status(404).json({ message: 'Escalation not found' });
});

// ─── Product Catalog ──────────────────────────────────────────────────────────

const CATALOG = [
  { sku:'SL-2024-081', name:'Loulou Small Chain Bag',           brand:'Saint Laurent', category:'Handbags',    price:1895, stock:4,  reorderPoint:2, location:'A-12', status:'in_stock',    color:'Black',   material:'Quilted Leather', dimensions:'7"W x 5"H x 2.5"D', description:'Iconic YSL Loulou bag in matelassé leather with aged-gold chain.' },
  { sku:'SL-2024-082', name:'Loulou Medium Chain Bag',          brand:'Saint Laurent', category:'Handbags',    price:2195, stock:2,  reorderPoint:2, location:'A-13', status:'low_stock',   color:'Ivory',   material:'Quilted Leather', dimensions:'9"W x 6"H x 3"D',   description:'Medium version of the Loulou with signature YSL clasp.' },
  { sku:'GU-2024-110', name:'Dionysus Small Shoulder Bag',      brand:'Gucci',         category:'Handbags',    price:2600, stock:3,  reorderPoint:2, location:'A-21', status:'in_stock',    color:'Beige',   material:'GG Supreme Canvas',dimensions:'10"W x 7"H x 4"D', description:'GG Supreme canvas with dionysus spur-inspired closure.' },
  { sku:'GU-2024-111', name:'Ophidia Mini GG Bag',              brand:'Gucci',         category:'Handbags',    price:1350, stock:0,  reorderPoint:2, location:'A-22', status:'out_of_stock', color:'Brown',  material:'GG Supreme Canvas',dimensions:'6"W x 4"H x 2"D',  description:'Compact mini bag with vintage-inspired Web stripe.' },
  { sku:'PR-2024-055', name:'Re-Edition 2005 Nylon Bag',        brand:'Prada',         category:'Handbags',    price:1490, stock:6,  reorderPoint:3, location:'A-31', status:'in_stock',    color:'Black',   material:'Re-Nylon',        dimensions:'8"W x 6"H x 3"D',   description:'Iconic re-edition bag in sustainable Re-Nylon.' },
  { sku:'PR-2024-056', name:'Galleria Saffiano Tote',           brand:'Prada',         category:'Handbags',    price:3200, stock:2,  reorderPoint:2, location:'A-32', status:'low_stock',   color:'Caramel', material:'Saffiano Leather', dimensions:'14"W x 10"H x 5"D', description:'Classic Galleria tote in crosshatch Saffiano leather.' },
  { sku:'BV-2024-030', name:'Arco Medium Tote',                 brand:'Bottega Veneta',category:'Handbags',    price:4300, stock:1,  reorderPoint:2, location:'A-41', status:'low_stock',   color:'Parakeet',material:'Intrecciato Leather',dimensions:'17"W x 10"H x 6"D','description':'Oversized tote in signature woven intrecciato nappa.' },
  { sku:'CE-2024-020', name:'Classic Box Bag',                  brand:'Céline',        category:'Handbags',    price:2950, stock:3,  reorderPoint:2, location:'A-51', status:'in_stock',    color:'Tan',     material:'Smooth Calfskin',  dimensions:'9"W x 5"H x 3"D',   description:'Vintage-inspired box bag with turn-lock closure.' },
  { sku:'LV-2024-200', name:'Neverfull MM Tote',                brand:'Louis Vuitton', category:'Handbags',    price:2080, stock:5,  reorderPoint:3, location:'A-61', status:'in_stock',    color:'Monogram',material:'Coated Canvas',    dimensions:'12"W x 11"H x 6"D', description:'Iconic Neverfull tote in classic monogram canvas.' },
  { sku:'CH-2024-001', name:'Classic Flap Bag Medium',          brand:'Chanel',        category:'Handbags',    price:9800, stock:2,  reorderPoint:1, location:'A-71', status:'low_stock',   color:'Black',   material:'Caviar Leather',   dimensions:'10"W x 6.5"H x 2.5"D','description':'Timeless Chanel 2.55 reissue in caviar with gold hardware.' },

  { sku:'MB-2024-300', name:'Heritage Briefcase',               brand:'Montblanc',     category:'Accessories', price:1200, stock:4,  reorderPoint:2, location:'B-11', status:'in_stock',    color:'Black',   material:'Full-Grain Leather',dimensions:'16"W x 12"H x 4"D', description:'Classic slim briefcase with combination lock.' },
  { sku:'HE-2024-400', name:'Clic H Bracelet',                  brand:'Hermès',        category:'Accessories', price:1175, stock:3,  reorderPoint:2, location:'B-21', status:'in_stock',    color:'Orange',  material:'Enamel / Palladium',dimensions:'2.5" diameter',     description:'Signature Hermès clic clac H bracelet in enamel.' },
  { sku:'TF-2024-500', name:'Metropolis Sunglasses',            brand:'Tom Ford',      category:'Accessories', price:450,  stock:8,  reorderPoint:4, location:'B-31', status:'in_stock',    color:'Tortoise',material:'Acetate',          dimensions:'57-18-140',          description:'Oversized rectangular frames with gradient lenses.' },
  { sku:'GU-2024-501', name:'Horsebit 1955 Belt',               brand:'Gucci',         category:'Accessories', price:490,  stock:6,  reorderPoint:3, location:'B-41', status:'in_stock',    color:'Brown',   material:'Leather',          dimensions:'1.25" width',        description:'Classic Gucci belt with antique gold horsebit buckle.' },
  { sku:'LV-2024-600', name:'Damier Ebene Card Holder',         brand:'Louis Vuitton', category:'Accessories', price:295,  stock:12, reorderPoint:5, location:'B-51', status:'in_stock',    color:'Brown',   material:'Coated Canvas',    dimensions:'4"W x 3"H',          description:'Slim card holder in Damier Ebene with 6 card slots.' },

  { sku:'RO-2024-700', name:'Datejust 36 Oystersteel',          brand:'Rolex',         category:'Watches',     price:9550, stock:1,  reorderPoint:1, location:'C-11', status:'low_stock',   color:'Silver',  material:'Oystersteel',      dimensions:'36mm case',          description:'Classic Datejust with fluted bezel and jubilee bracelet.' },
  { sku:'IW-2024-710', name:'Portofino Automatic 40',           brand:'IWC',           category:'Watches',     price:6700, stock:2,  reorderPoint:1, location:'C-12', status:'in_stock',    color:'White',   material:'Stainless Steel',  dimensions:'40mm case',          description:'Elegant dress watch with slim profile and leather strap.' },
  { sku:'AP-2024-720', name:'Royal Oak Selfwinding 41',         brand:'Audemars Piguet',category:'Watches',    price:24500,stock:1,  reorderPoint:1, location:'C-13', status:'low_stock',   color:'Blue',    material:'Stainless Steel',  dimensions:'41mm case',          description:'Iconic octagonal bezel design on integrated bracelet.' },

  { sku:'TI-2024-800', name:'1837 Circle Ring',                 brand:'Tiffany & Co.', category:'Jewellery',   price:625,  stock:7,  reorderPoint:3, location:'D-11', status:'in_stock',    color:'Silver',  material:'Sterling Silver',  dimensions:'Various sizes',      description:'Clean circular band in polished sterling silver.' },
  { sku:'CA-2024-810', name:'Love Bracelet',                    brand:'Cartier',       category:'Jewellery',   price:6900, stock:3,  reorderPoint:2, location:'D-21', status:'in_stock',    color:'Yellow Gold',material:'18K Yellow Gold',  dimensions:'Size 16, 17, 18, 19','description':'Iconic screw-motif bangle with screwdriver closure.' },
  { sku:'BU-2024-820', name:'B.zero1 Ring',                     brand:'Bulgari',       category:'Jewellery',   price:1450, stock:5,  reorderPoint:3, location:'D-31', status:'in_stock',    color:'White Gold',material:'18K White Gold',   dimensions:'Various sizes',      description:'Spiral ring inspired by the Colosseum architecture.' },

  { sku:'MN-2024-900', name:'Deerskin Driving Gloves',          brand:'Merola',        category:'Gloves',      price:295,  stock:9,  reorderPoint:4, location:'E-11', status:'in_stock',    color:'Cognac',  material:'Deerskin',         dimensions:'S, M, L, XL',        description:'Classic driving gloves with knuckle perforations.' },
  { sku:'PS-2024-910', name:'Cashmere Wrap Scarf',              brand:'Portolano',     category:'Scarves',     price:345,  stock:11, reorderPoint:5, location:'E-21', status:'in_stock',    color:'Camel',   material:'100% Cashmere',    dimensions:'72" x 14"',          description:'Luxuriously soft wrap scarf in pure cashmere.' },
  { sku:'HE-2024-920', name:'Cashmere Blanket Scarf',           brand:'Hermès',        category:'Scarves',     price:1450, stock:4,  reorderPoint:2, location:'E-22', status:'in_stock',    color:'Multicolor',material:'Cashmere',         dimensions:'55" x 55"',          description:'Oversized scarf in signature Hermès print.' },
  { sku:'SU-2024-930', name:'Cashmere Ribbed Beanie',           brand:'Saks Fifth Ave',category:'Hats',        price:95,   stock:20, reorderPoint:8, location:'E-31', status:'in_stock',    color:'Navy',    material:'100% Cashmere',    dimensions:'One Size',           description:'Classic ribbed beanie in soft cashmere knit.' },
];

const CATEGORIES = [...new Set(CATALOG.map(p => p.category))];
const BRANDS     = [...new Set(CATALOG.map(p => p.brand))].sort();

// List / search catalog
app.get('/api/v1/catalog', (req, res) => {
  const { q = '', category, brand, status, limit = '50', offset = '0' } = req.query;
  let results = CATALOG;
  if (q)        results = results.filter(p => [p.name, p.sku, p.brand, p.description].some(f => f.toLowerCase().includes(q.toLowerCase())));
  if (category) results = results.filter(p => p.category === category);
  if (brand)    results = results.filter(p => p.brand === brand);
  if (status)   results = results.filter(p => p.status === status);
  const total = results.length;
  results = results.slice(parseInt(offset), parseInt(offset) + parseInt(limit));
  res.json({ products: results, total, categories: CATEGORIES, brands: BRANDS });
});

// Lookup by SKU
app.get('/api/v1/catalog/:sku', (req, res) => {
  const product = CATALOG.find(p => p.sku === req.params.sku);
  product ? res.json(product) : res.status(404).json({ message: `SKU ${req.params.sku} not found` });
});

// ─── Agent Trace ──────────────────────────────────────────────────────────────

function buildChatTrace(agentType = 'policy') {
  const t0 = Date.now() - 420;
  return {
    traceId: `trace-${crypto.randomBytes(6).toString('hex')}`,
    pipeline: 'chat',
    totalMs: 420,
    spans: [
      { id:'s1', name:'User Input',           type:'input',    status:'done', startMs:0,   durationMs:2,   description:'Query received from associate', meta:{} },
      { id:'s2', name:'Safety Pre-Check',      type:'safety',   status:'done', startMs:2,   durationMs:38,  description:'Injection detection · PII scan · Content rules',
        meta:{ injectionDetected:false, piiDetected:false, contentFlagged:false, layers:['injection-block','rules-engine','pii-filter'] } },
      { id:'s3', name:'LangGraph Coordinator', type:'orchestrator', status:'done', startMs:40,  durationMs:18,  description:'Orchestrates multi-agent pipeline via state graph',
        meta:{ graphNodes:['coordinator','router','retriever','generator','validator'], stateTransitions:4 } },
      { id:'s4', name:'Agent Router',          type:'router',   status:'done', startMs:58,  durationMs:22,  description:'Classifies query intent and selects specialist agent',
        meta:{ selectedAgent: agentType, confidence:0.94, alternativesConsidered:['product','policy','training','inventory'] } },
      { id:'s5', name:`${agentType.charAt(0).toUpperCase()+agentType.slice(1)} Agent`, type:'agent', status:'done', startMs:80,  durationMs:35,
        description:`Specialist agent for ${agentType} domain knowledge`, meta:{ domain: agentType } },
      { id:'s6', name:'RAG Retrieval',         type:'retrieval', status:'done', startMs:115, durationMs:145, description:'Vector similarity search · Context assembly · Re-ranking',
        meta:{ vectorSearchMs:98, docsRetrieved:8, docsAfterRerank:3, embeddingModel:'text-embedding-3-small' } },
      { id:'s7', name:'LLM Generation',        type:'llm',      status:'done', startMs:260, durationMs:128, description:'GPT-4o generates grounded response from retrieved context',
        meta:{ model:'gpt-4o', promptTokens:1240, completionTokens:186, totalTokens:1426 } },
      { id:'s8', name:'Safety Post-Check',     type:'safety',   status:'done', startMs:388, durationMs:22,  description:'Response validation · Hallucination check · PII redaction',
        meta:{ safetyLevel:'safe', piiRedacted:false, confidenceScore:0.91 } },
      { id:'s9', name:'Response',              type:'output',   status:'done', startMs:410, durationMs:10,  description:'Structured response delivered to client', meta:{} },
    ],
    agentBranches: [
      { id:'product',   label:'Product Agent',   active: agentType==='product',   durationMs: agentType==='product'   ? 35 : null },
      { id:'policy',    label:'Policy Agent',    active: agentType==='policy',    durationMs: agentType==='policy'    ? 35 : null },
      { id:'training',  label:'Training Agent',  active: agentType==='training',  durationMs: agentType==='training'  ? 35 : null },
      { id:'inventory', label:'Inventory Agent', active: agentType==='inventory', durationMs: agentType==='inventory' ? 35 : null },
      { id:'fallback',  label:'Fallback Agent',  active: agentType==='fallback',  durationMs: agentType==='fallback'  ? 35 : null },
    ],
  };
}

function buildCatalogTrace() {
  return {
    traceId: `trace-${crypto.randomBytes(6).toString('hex')}`,
    pipeline: 'catalog',
    totalMs: 48,
    spans: [
      { id:'c1', name:'User Request',       type:'input',    status:'done', startMs:0,  durationMs:1,  description:'Catalog request received (search or SKU lookup)', meta:{} },
      { id:'c2', name:'Auth & RBAC Check',  type:'safety',   status:'done', startMs:1,  durationMs:4,  description:'JWT verified · Permission check: products:read', meta:{ permission:'products:read', granted:true } },
      { id:'c3', name:'Catalog Service',    type:'orchestrator', status:'done', startMs:5,  durationMs:6,  description:'Routes to search or direct SKU lookup handler', meta:{} },
      { id:'c4', name:'Search Engine',      type:'router',   status:'done', startMs:11, durationMs:18, description:'Full-text search · Category/brand/status facet filters · Pagination',
        meta:{ indexedFields:['name','sku','brand','description'], filtersApplied:2 } },
      { id:'c5', name:'Product Database',   type:'retrieval', status:'done', startMs:29, durationMs:12, description:'In-memory product store query with field projection', meta:{ totalProducts:25, matched:10 } },
      { id:'c6', name:'Response Serialise', type:'output',   status:'done', startMs:41, durationMs:7,  description:'JSON serialisation · Pagination envelope · Category/brand aggregates', meta:{} },
    ],
  };
}

app.get('/api/v1/trace/chat', (req, res) => {
  const agent = req.query.agent ?? 'policy';
  res.json(buildChatTrace(agent));
});

app.get('/api/v1/trace/catalog', (_req, res) => {
  res.json(buildCatalogTrace());
});

// ─── Orders & Returns ─────────────────────────────────────────────────────────

const ORDERS = [
  { id:'ORD-10041', customerId:'cust-001', customerName:'Amanda Chen',      customerEmail:'a.chen@email.com',   storeId:'store-001', associateId:'usr-3', status:'completed',  paymentStatus:'paid',    channel:'in_store',  placedAt:'2026-02-24T10:15:00Z', completedAt:'2026-02-24T10:32:00Z', subtotal:4095, tax:348, total:4443, items:[{sku:'SL-2024-081',name:'Loulou Small Chain Bag',qty:1,unitPrice:1895,total:1895},{sku:'GU-2024-501',name:'Horsebit 1955 Belt',qty:1,unitPrice:490,total:490},{sku:'TF-2024-500',name:'Metropolis Sunglasses',qty:1,unitPrice:450,total:450},{sku:'LV-2024-600',name:'Damier Ebene Card Holder',qty:2,unitPrice:295,total:590},{sku:'PS-2024-910',name:'Cashmere Wrap Scarf',qty:2,unitPrice:345,total:690}], notes:'Client is a loyal Saks Insider. Gift wrapped.' },
  { id:'ORD-10042', customerId:'cust-002', customerName:'James Thornton',   customerEmail:'j.thornton@corp.net', storeId:'store-001', associateId:'usr-3', status:'completed',  paymentStatus:'paid',    channel:'in_store',  placedAt:'2026-02-24T13:45:00Z', completedAt:'2026-02-24T14:10:00Z', subtotal:9800, tax:833, total:10633, items:[{sku:'CH-2024-001',name:'Classic Flap Bag Medium',qty:1,unitPrice:9800,total:9800}], notes:'Anniversary gift. Express alterations requested.' },
  { id:'ORD-10043', customerId:'cust-003', customerName:'Sofia Reyes',      customerEmail:'sofia.r@mail.com',   storeId:'store-001', associateId:'usr-3', status:'pending',    paymentStatus:'pending', channel:'in_store',  placedAt:'2026-02-25T09:20:00Z', completedAt:null,                   subtotal:7650, tax:650, total:8300, items:[{sku:'AP-2024-720',name:'Royal Oak Selfwinding 41',qty:1,unitPrice:24500,total:24500}], notes:'Watch on hold — awaiting wire transfer confirmation.' },
  { id:'ORD-10044', customerId:'cust-004', customerName:'Michael Okafor',   customerEmail:'m.okafor@biz.io',    storeId:'store-001', associateId:'usr-4', status:'completed',  paymentStatus:'paid',    channel:'phone',     placedAt:'2026-02-25T11:00:00Z', completedAt:'2026-02-25T11:45:00Z', subtotal:2080, tax:177, total:2257, items:[{sku:'LV-2024-200',name:'Neverfull MM Tote',qty:1,unitPrice:2080,total:2080}], notes:'Ship to home address.' },
  { id:'ORD-10045', customerId:'cust-005', customerName:'Priya Nair',       customerEmail:'priya.n@example.com',storeId:'store-001', associateId:'usr-3', status:'processing', paymentStatus:'paid',    channel:'online',    placedAt:'2026-02-25T14:30:00Z', completedAt:null,                   subtotal:6250, tax:531, total:6781, items:[{sku:'CA-2024-810',name:'Love Bracelet',qty:1,unitPrice:6900,total:6900}], notes:'Online order — ready for pick-up notification sent.' },
  { id:'ORD-10046', customerId:'cust-006', customerName:'David Laurent',    customerEmail:'d.laurent@luxe.fr',  storeId:'store-001', associateId:'usr-3', status:'completed',  paymentStatus:'paid',    channel:'in_store',  placedAt:'2026-02-26T10:00:00Z', completedAt:'2026-02-26T10:30:00Z', subtotal:3145, tax:267, total:3412, items:[{sku:'PR-2024-055',name:'Re-Edition 2005 Nylon Bag',qty:1,unitPrice:1490,total:1490},{sku:'HE-2024-400',name:'Clic H Bracelet',qty:1,unitPrice:1175,total:1175},{sku:'SU-2024-930',name:'Cashmere Ribbed Beanie',qty:2,unitPrice:95,total:190}], notes:'' },
  { id:'ORD-10047', customerId:'cust-007', customerName:'Yuki Tanaka',      customerEmail:'y.tanaka@co.jp',     storeId:'store-001', associateId:'usr-4', status:'cancelled',  paymentStatus:'refunded',channel:'online',    placedAt:'2026-02-26T15:00:00Z', completedAt:null,                   subtotal:2600, tax:221, total:2821, items:[{sku:'GU-2024-110',name:'Dionysus Small Shoulder Bag',qty:1,unitPrice:2600,total:2600}], notes:'Cancelled at customer request before dispatch.' },
  { id:'ORD-10048', customerId:'cust-008', customerName:'Rachel Goldstein', customerEmail:'r.gold@nyc.com',     storeId:'store-001', associateId:'usr-3', status:'completed',  paymentStatus:'paid',    channel:'in_store',  placedAt:'2026-02-27T09:10:00Z', completedAt:'2026-02-27T09:45:00Z', subtotal:15450,tax:1313,total:16763, items:[{sku:'RO-2024-700',name:'Datejust 36 Oystersteel',qty:1,unitPrice:9550,total:9550},{sku:'BV-2024-030',name:'Arco Medium Tote',qty:1,unitPrice:4300,total:4300},{sku:'TI-2024-800',name:'1837 Circle Ring',qty:2,unitPrice:625,total:1250}], notes:'VIP client — personal stylist present.' },
  { id:'ORD-10049', customerId:'cust-009', customerName:'Carlos Rivera',    customerEmail:'c.rivera@mx.com',    storeId:'store-001', associateId:'usr-3', status:'processing', paymentStatus:'paid',    channel:'in_store',  placedAt:'2026-02-27T11:30:00Z', completedAt:null,                   subtotal:8500, tax:723, total:9223, items:[{sku:'IW-2024-710',name:'Portofino Automatic 40',qty:1,unitPrice:6700,total:6700},{sku:'MB-2024-300',name:'Heritage Briefcase',qty:1,unitPrice:1200,total:1200}], notes:'Engraving requested on watch caseback.' },
  { id:'ORD-10050', customerId:'cust-010', customerName:'Emma Williams',    customerEmail:'emma.w@uk.net',      storeId:'store-001', associateId:'usr-4', status:'completed',  paymentStatus:'paid',    channel:'phone',     placedAt:'2026-02-27T14:00:00Z', completedAt:'2026-02-27T15:00:00Z', subtotal:5145, tax:437, total:5582, items:[{sku:'CE-2024-020',name:'Classic Box Bag',qty:1,unitPrice:2950,total:2950},{sku:'BU-2024-820',name:'B.zero1 Ring',qty:1,unitPrice:1450,total:1450},{sku:'MN-2024-900',name:'Deerskin Driving Gloves',qty:1,unitPrice:295,total:295}], notes:'' },
];

let RETURNS = [
  { id:'RET-2001', orderId:'ORD-10041', customerId:'cust-001', customerName:'Amanda Chen',    storeId:'store-001', associateId:'usr-3', status:'approved',   reason:'size_fit',     reasonNote:'Belt too large — needs size 80.',        items:[{sku:'GU-2024-501',name:'Horsebit 1955 Belt',qty:1,unitPrice:490,refundAmount:490}],    refundTotal:490,  refundMethod:'original_payment', requestedAt:'2026-02-26T10:00:00Z', resolvedAt:'2026-02-26T11:00:00Z', notes:'Exchanged for size 80 in-store.' },
  { id:'RET-2002', orderId:'ORD-10042', customerId:'cust-002', customerName:'James Thornton', storeId:'store-001', associateId:'usr-3', status:'pending',     reason:'defective',    reasonNote:'Clasp mechanism feels loose.',           items:[{sku:'CH-2024-001',name:'Classic Flap Bag Medium',qty:1,unitPrice:9800,refundAmount:9800}], refundTotal:9800, refundMethod:'store_credit',     requestedAt:'2026-02-27T09:30:00Z', resolvedAt:null,                   notes:'Sent to Chanel SA for inspection.' },
  { id:'RET-2003', orderId:'ORD-10044', customerId:'cust-004', customerName:'Michael Okafor', storeId:'store-001', associateId:'usr-4', status:'pending',     reason:'changed_mind', reasonNote:'Preferred the Monogram Artsy instead.', items:[{sku:'LV-2024-200',name:'Neverfull MM Tote',qty:1,unitPrice:2080,refundAmount:2080}],   refundTotal:2080, refundMethod:'original_payment', requestedAt:'2026-02-27T10:00:00Z', resolvedAt:null,                   notes:'Within 30-day window. Item in perfect condition.' },
  { id:'RET-2004', orderId:'ORD-10046', customerId:'cust-006', customerName:'David Laurent',  storeId:'store-001', associateId:'usr-3', status:'completed',   reason:'gift_return',  reasonNote:'Duplicate gift received.',               items:[{sku:'HE-2024-400',name:'Clic H Bracelet',qty:1,unitPrice:1175,refundAmount:1175}],    refundTotal:1175, refundMethod:'store_credit',     requestedAt:'2026-02-27T11:00:00Z', resolvedAt:'2026-02-27T12:00:00Z', notes:'Store credit issued. Customer happy.' },
  { id:'RET-2005', orderId:'ORD-10047', customerId:'cust-007', customerName:'Yuki Tanaka',    storeId:'store-001', associateId:'usr-4', status:'completed',   reason:'cancelled',    reasonNote:'Order cancelled before shipment.',       items:[{sku:'GU-2024-110',name:'Dionysus Small Shoulder Bag',qty:1,unitPrice:2600,refundAmount:2600}], refundTotal:2600, refundMethod:'original_payment', requestedAt:'2026-02-26T16:00:00Z', resolvedAt:'2026-02-26T17:00:00Z', notes:'Full refund processed automatically.' },
  { id:'RET-2006', orderId:'ORD-10048', customerId:'cust-008', customerName:'Rachel Goldstein',storeId:'store-001', associateId:'usr-3', status:'rejected',    reason:'outside_window',reasonNote:'Purchase date exceeds 30-day return policy.',items:[{sku:'TI-2024-800',name:'1837 Circle Ring',qty:1,unitPrice:625,refundAmount:0}],      refundTotal:0,    refundMethod:'none',             requestedAt:'2026-02-27T13:00:00Z', resolvedAt:'2026-02-27T13:30:00Z', notes:'Ring purchased 45 days ago. Policy exception denied by manager.' },
];

// Orders
app.get('/api/v1/orders', (req, res) => {
  const { status, channel, q, limit = '20', offset = '0' } = req.query;
  let results = [...ORDERS];
  if (status)  results = results.filter(o => o.status === status);
  if (channel) results = results.filter(o => o.channel === channel);
  if (q) {
    const ql = q.toLowerCase();
    results = results.filter(o =>
      o.id.toLowerCase().includes(ql) ||
      o.customerName.toLowerCase().includes(ql) ||
      o.customerEmail.toLowerCase().includes(ql) ||
      o.items.some(i => i.name.toLowerCase().includes(ql) || i.sku.toLowerCase().includes(ql))
    );
  }
  const total = results.length;
  const summary = {
    totalRevenue: ORDERS.filter(o=>o.status!=='cancelled').reduce((s,o)=>s+o.total,0),
    completedCount: ORDERS.filter(o=>o.status==='completed').length,
    processingCount: ORDERS.filter(o=>o.status==='processing').length,
    pendingCount: ORDERS.filter(o=>o.status==='pending').length,
  };
  res.json({ orders: results.slice(parseInt(offset), parseInt(offset)+parseInt(limit)), total, summary });
});

app.get('/api/v1/orders/:id', (req, res) => {
  const order = ORDERS.find(o => o.id === req.params.id);
  order ? res.json(order) : res.status(404).json({ message: `Order ${req.params.id} not found` });
});

// Returns
app.get('/api/v1/returns', (req, res) => {
  const { status, q, limit = '20', offset = '0' } = req.query;
  let results = [...RETURNS];
  if (status) results = results.filter(r => r.status === status);
  if (q) {
    const ql = q.toLowerCase();
    results = results.filter(r =>
      r.id.toLowerCase().includes(ql) ||
      r.orderId.toLowerCase().includes(ql) ||
      r.customerName.toLowerCase().includes(ql) ||
      r.items.some(i => i.name.toLowerCase().includes(ql))
    );
  }
  const summary = {
    pendingCount: RETURNS.filter(r=>r.status==='pending').length,
    approvedCount: RETURNS.filter(r=>r.status==='approved').length,
    completedCount: RETURNS.filter(r=>r.status==='completed').length,
    totalRefunded: RETURNS.filter(r=>r.status!=='rejected').reduce((s,r)=>s+r.refundTotal,0),
  };
  res.json({ returns: results.slice(parseInt(offset), parseInt(offset)+parseInt(limit)), total: results.length, summary });
});

app.get('/api/v1/returns/:id', (req, res) => {
  const ret = RETURNS.find(r => r.id === req.params.id);
  ret ? res.json(ret) : res.status(404).json({ message: `Return ${req.params.id} not found` });
});

app.patch('/api/v1/returns/:id', (req, res) => {
  const ret = RETURNS.find(r => r.id === req.params.id);
  if (!ret) return res.status(404).json({ message: 'Return not found' });
  Object.assign(ret, req.body, { resolvedAt: new Date().toISOString() });
  res.json(ret);
});

app.post('/api/v1/returns', (req, res) => {
  const body = req.body ?? {};
  const order = ORDERS.find(o => o.id === body.orderId);
  if (!order) return res.status(404).json({ message: `Order ${body.orderId} not found` });
  const newReturn = {
    id: `RET-${2007 + RETURNS.length}`,
    orderId: body.orderId,
    customerId: order.customerId,
    customerName: order.customerName,
    storeId: order.storeId,
    associateId: order.associateId,
    status: 'pending',
    reason: body.reason ?? 'changed_mind',
    reasonNote: body.reasonNote ?? '',
    items: body.items ?? order.items.map(i => ({ ...i, refundAmount: i.unitPrice * i.qty })),
    refundTotal: (body.items ?? order.items).reduce((s, i) => s + (i.refundAmount ?? i.unitPrice * i.qty), 0),
    refundMethod: body.refundMethod ?? 'original_payment',
    requestedAt: new Date().toISOString(),
    resolvedAt: null,
    notes: body.notes ?? '',
  };
  RETURNS.push(newReturn);
  res.status(201).json(newReturn);
});

// ─── Sessions ─────────────────────────────────────────────────────────────────

app.get('/api/v1/sessions', (_req, res) => res.json({ sessions: [], total: 0 }));

// ─── Health ───────────────────────────────────────────────────────────────────

app.get('/health', (_req, res) => {
  res.json({ status: 'healthy', version: '1.0.0-mock', timestamp: new Date().toISOString(), services: { postgresql: 'mock', redis: 'mock', coordinator: 'mock' } });
});

// ─── Start ────────────────────────────────────────────────────────────────────

app.listen(PORT, '0.0.0.0', () => {
  console.log(`[mock-api] SAKS Mock Backend running on http://0.0.0.0:${PORT}`);
  console.log('[mock-api] Demo credentials:');
  console.log('  admin@saks.demo     / Admin1234');
  console.log('  manager@saks.demo   / Manager1234');
  console.log('  associate@saks.demo / Associate1234');
});
