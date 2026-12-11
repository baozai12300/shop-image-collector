(() => {
  const HISTORY_KEY = 'shop_collector_history_v1';

  const state = {
    inputMode: 'single', // 'single' | 'batch' | 'store' | 'import'
    scrapeMode: 'auto', // 'auto' | 'fast' | 'browser'
    includeDetails: true,
    loading: false,

    // Active product view
    currentProduct: null,
    selectedIds: new Set(),
    activeCategory: 'all',
    minSize: 0,
    dimensions: {}, // { [imgId]: { w, h } }

    // Batch view
    batchResults: [],
    activeBatchIndex: 0,

    // Store view
    storeData: null,
    selectedStoreProductIds: new Set(),

    // Lightbox
    lightboxList: [],
    lightboxIndex: 0,

    // History
    history: loadHistory(),
  };

  // DOM helpers
  const $ = (id) => document.getElementById(id);

  const els = {
    engineStatus: $('engineStatus'),
    historyCount: $('historyCount'),
    openHistoryBtn: $('openHistoryBtn'),
    closeHistoryBtn: $('closeHistoryBtn'),
    clearHistoryBtn: $('clearHistoryBtn'),
    historyBackdrop: $('historyBackdrop'),
    historyDrawer: $('historyDrawer'),
    historyList: $('historyList'),

    panelSingle: $('panelSingle'),
    panelBatch: $('panelBatch'),
    panelStore: $('panelStore'),
    panelImport: $('panelImport'),
    singleUrlInput: $('singleUrlInput'),
    batchUrlInput: $('batchUrlInput'),
    storeUrlInput: $('storeUrlInput'),
    storeLimitSelect: $('storeLimitSelect'),
    htmlDropZone: $('htmlDropZone'),
    htmlFileInput: $('htmlFileInput'),
    importHtmlInput: $('importHtmlInput'),
    pasteBtn: $('pasteBtn'),
    pasteBatchBtn: $('pasteBatchBtn'),
    pasteImportBtn: $('pasteImportBtn'),
    analyzeBtn: $('analyzeBtn'),
    analyzeBtnText: $('analyzeBtnText'),
    btnSpinner: $('btnSpinner'),
    optionsRow: $('optionsRow'),
    includeDetailsCheck: $('includeDetailsCheck'),
    alertBanner: $('alertBanner'),

    storeResultsSection: $('storeResultsSection'),
    storeTitle: $('storeTitle'),
    storeSubtitle: $('storeSubtitle'),
    storeProductsGrid: $('storeProductsGrid'),
    selectAllStoreProductsBtn: $('selectAllStoreProductsBtn'),
    downloadSelectedStoreZipBtn: $('downloadSelectedStoreZipBtn'),

    batchStrip: $('batchStrip'),
    batchSummaryText: $('batchSummaryText'),
    batchTabs: $('batchTabs'),
    exportBatchCsvBtn: $('exportBatchCsvBtn'),
    downloadBatchZipBtn: $('downloadBatchZipBtn'),

    resultsSection: $('resultsSection'),
    summaryThumb: $('summaryThumb'),
    summaryPlatform: $('summaryPlatform'),
    summaryPrice: $('summaryPrice'),
    summaryMethod: $('summaryMethod'),
    summaryDuration: $('summaryDuration'),
    summaryTitle: $('summaryTitle'),
    summaryDesc: $('summaryDesc'),
    summaryUrl: $('summaryUrl'),

    cntAll: $('cntAll'),
    cntMain: $('cntMain'),
    cntSku: $('cntSku'),
    cntDetail: $('cntDetail'),
    sizeFilterSelect: $('sizeFilterSelect'),
    toggleSelectAllBtn: $('toggleSelectAllBtn'),
    copyUrlsBtn: $('copyUrlsBtn'),
    exportCsvBtn: $('exportCsvBtn'),
    downloadZipBtn: $('downloadZipBtn'),
    downloadZipLabel: $('downloadZipLabel'),
    imageGrid: $('imageGrid'),
    emptyGridState: $('emptyGridState'),

    lightbox: $('lightbox'),
    lightboxImg: $('lightboxImg'),
    lightboxMeta: $('lightboxMeta'),
    lightboxClose: $('lightboxClose'),
    lightboxPrev: $('lightboxPrev'),
    lightboxNext: $('lightboxNext'),
    lightboxCopyBtn: $('lightboxCopyBtn'),
    lightboxDownloadBtn: $('lightboxDownloadBtn'),

    morePlatformsBtn: $('morePlatformsBtn'),
    platformsModal: $('platformsModal'),
    closePlatformsModal: $('closePlatformsModal'),
    toastContainer: $('toastContainer'),
  };

  // --- Utilities ---
  function toast(message) {
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = message;
    els.toastContainer.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.2s ease';
      setTimeout(() => el.remove(), 220);
    }, 2600);
  }

  function showAlert(message, type = 'error', options = {}) {
    if (!message) {
      els.alertBanner.classList.add('hidden');
      els.alertBanner.innerHTML = '';
      return;
    }
    els.alertBanner.className = `alert-banner ${type}`;
    els.alertBanner.innerHTML = '';
    const span = document.createElement('span');
    span.textContent = message;
    els.alertBanner.appendChild(span);

    const suggestImport =
      options.suggestImport ||
      /(安全验证|人机验证|限流|403|Temu|网页导入)/.test(message);

    if (suggestImport && state.inputMode !== 'import') {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'alert-jump-btn';
      btn.textContent = '改用网页导入 →';
      btn.addEventListener('click', () => switchInputMode('import'));
      els.alertBanner.appendChild(btn);
    }
  }

  function proxyUrl(imgUrl, referer = '') {
    const params = new URLSearchParams({ url: imgUrl });
    if (referer) params.set('referer', referer);
    return `/api/proxy-image?${params.toString()}`;
  }

  function categoryLabel(cat) {
    if (cat === 'sku') return 'SKU 图';
    if (cat === 'detail') return '详情图';
    return '主图';
  }

  function methodLabel(method) {
    if (!method) return '';
    if (method.includes('official-api')) return '官方 API 极速提取';
    if (method.includes('html-import')) return '网页文件/源码导入';
    if (method.includes('json')) return 'JSON 极速接口';
    if (method.includes('browser')) return '浏览器渲染引擎';
    return '智能 HTML 解析';
  }

  function loadHistory() {
    try {
      const raw = localStorage.getItem(HISTORY_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  }

  function saveToHistory(product) {
    if (!product || !product.url) return;
    const entry = {
      url: product.url,
      title: product.title,
      price: product.price,
      platform: product.platform,
      cover: product.images?.[0]?.url || '',
      count: product.images?.length || 0,
      savedAt: Date.now(),
      data: product,
    };
    state.history = [entry, ...state.history.filter((h) => h.url !== product.url)].slice(0, 30);
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(state.history));
    } catch {
      // storage quota full, keep smaller subset
      state.history = state.history.slice(0, 10);
      try {
        localStorage.setItem(HISTORY_KEY, JSON.stringify(state.history));
      } catch {
        // ignore
      }
    }
    renderHistory();
  }

  // --- Health Check ---
  async function checkHealth() {
    try {
      const res = await fetch('/api/health');
      const data = await res.json();
      if (data.ok) {
        els.engineStatus.classList.add('ready');
        els.engineStatus.querySelector('.engine-text').textContent = data.browserAvailable
          ? `服务端引擎就绪`
          : '极速引擎就绪';
      }
    } catch {
      els.engineStatus.querySelector('.engine-text').textContent = '服务未连接';
    }
  }

  // --- Mode & Settings Handlers ---
  function switchInputMode(mode) {
    state.inputMode = mode;
    document.querySelectorAll('.mode-tab').forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
    els.panelSingle.classList.toggle('hidden', mode !== 'single');
    els.panelBatch.classList.toggle('hidden', mode !== 'batch');
    els.panelStore.classList.toggle('hidden', mode !== 'store');
    els.panelImport.classList.toggle('hidden', mode !== 'import');
    els.optionsRow.classList.toggle('hidden', mode === 'store' || mode === 'import');

    if (mode === 'single') {
      els.analyzeBtnText.textContent = '开始采集产品图';
    } else if (mode === 'batch') {
      els.analyzeBtnText.textContent = '开始批量采集';
    } else if (mode === 'store') {
      els.analyzeBtnText.textContent = '扫描店铺全部商品';
    } else {
      els.analyzeBtnText.textContent = '解析提取全部高清产品图';
    }
    showAlert('');
  }

  document.querySelectorAll('.mode-tab').forEach((btn) => {
    btn.addEventListener('click', () => switchInputMode(btn.dataset.mode));
  });

  document.querySelectorAll('#scrapeModeSwitch .pill-opt').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.scrapeMode = btn.dataset.val;
      document
        .querySelectorAll('#scrapeModeSwitch .pill-opt')
        .forEach((b) => b.classList.toggle('active', b === btn));
    });
  });

  els.includeDetailsCheck.addEventListener('change', (e) => {
    state.includeDetails = e.target.checked;
  });

  // Paste buttons
  async function readClipboard() {
    try {
      return await navigator.clipboard.readText();
    } catch {
      toast('浏览器未授予剪贴板权限，请直接按 Ctrl+V 粘贴');
      return null;
    }
  }

  function syncPasteButtonVisibility() {
    const hasText = els.singleUrlInput.value.trim().length > 0;
    els.pasteBtn.classList.toggle('hidden', hasText);
  }

  els.singleUrlInput.addEventListener('input', syncPasteButtonVisibility);
  els.singleUrlInput.addEventListener('change', syncPasteButtonVisibility);

  els.pasteBtn.addEventListener('click', async () => {
    const text = await readClipboard();
    if (text !== null) {
      els.singleUrlInput.value = text.trim();
      syncPasteButtonVisibility();
      els.singleUrlInput.focus();
      toast('已粘贴链接');
    }
  });

  els.pasteBatchBtn.addEventListener('click', async () => {
    const text = await readClipboard();
    if (text !== null) {
      els.batchUrlInput.value = text.trim();
      els.batchUrlInput.focus();
      toast('已粘贴到批量列表');
    }
  });

  els.pasteImportBtn.addEventListener('click', async () => {
    const text = await readClipboard();
    if (text !== null) {
      els.importHtmlInput.value = text;
      els.importHtmlInput.focus();
      toast(`已粘贴源码 (${Math.max(1, Math.round(text.length / 1024))} KB)`);
    }
  });

  // Drag & drop or file picker for saved .html files (auto-extract immediately!)
  async function handleImportedFile(file) {
    if (!file) return;
    if (file.size > 24 * 1024 * 1024) {
      showAlert('文件过大（超过 24MB），请保存网页时选择「网页，仅 HTML」后再试');
      return;
    }
    try {
      const content = await file.text();
      toast(`已读取 ${file.name}，正在自动提取高清原图...`);
      await runHtmlImport(content);
    } catch (err) {
      showAlert(`读取文件失败：${err.message}`);
    }
  }

  els.htmlDropZone.addEventListener('click', () => els.htmlFileInput.click());
  els.htmlDropZone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      els.htmlFileInput.click();
    }
  });
  els.htmlFileInput.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (file) handleImportedFile(file);
    e.target.value = '';
  });
  els.htmlDropZone.addEventListener('dragover', (e) => {
    e.preventDefault();
    els.htmlDropZone.classList.add('dragover');
  });
  els.htmlDropZone.addEventListener('dragleave', () => {
    els.htmlDropZone.classList.remove('dragover');
  });
  els.htmlDropZone.addEventListener('drop', (e) => {
    e.preventDefault();
    els.htmlDropZone.classList.remove('dragover');
    const file = e.dataTransfer?.files?.[0];
    if (file) handleImportedFile(file);
  });

  els.singleUrlInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !state.loading) handleAnalyze();
  });

  els.storeUrlInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !state.loading) handleAnalyze();
  });

  els.analyzeBtn.addEventListener('click', handleAnalyze);

  function setLoading(isLoading, label) {
    state.loading = isLoading;
    els.analyzeBtn.disabled = isLoading;
    els.btnSpinner.classList.toggle('hidden', !isLoading);
    if (label) {
      els.analyzeBtnText.textContent = label;
    } else {
      els.analyzeBtnText.textContent =
        state.inputMode === 'batch'
          ? '开始批量采集'
          : state.inputMode === 'store'
          ? '扫描店铺全部商品'
          : state.inputMode === 'import'
          ? '解析提取全部高清产品图'
          : '开始采集产品图';
    }
  }

  // --- Main Scrape Dispatcher ---
  async function handleAnalyze() {
    showAlert('');
    if (state.inputMode === 'single') {
      const url = els.singleUrlInput.value.trim();
      if (!url) {
        showAlert('请先输入或粘贴一个商品链接');
        els.singleUrlInput.focus();
        return;
      }
      await runSingleScrape(url);
    } else if (state.inputMode === 'batch') {
      const lines = els.batchUrlInput.value
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (lines.length === 0) {
        showAlert('请在输入框中粘贴至少一个商品链接（每行一条）');
        els.batchUrlInput.focus();
        return;
      }
      await runBatchScrape(lines);
    } else if (state.inputMode === 'import') {
      const html = els.importHtmlInput.value.trim();
      if (!html) {
        showAlert('请把保存的 .html 文件拖入上方虚线框，或粘贴网页源码 / 图片链接');
        els.importHtmlInput.focus();
        return;
      }
      await runHtmlImport(html);
    } else {
      const url = els.storeUrlInput.value.trim();
      if (!url) {
        showAlert('请输入 Shopify 店铺首页或分类页链接');
        els.storeUrlInput.focus();
        return;
      }
      await runStoreScrape(url, Number(els.storeLimitSelect.value) || 40);
    }
  }

  async function runHtmlImport(html) {
    setLoading(true, '正在解析网页中的所有高清产品图...');
    els.batchStrip.classList.add('hidden');
    els.storeResultsSection.classList.add('hidden');

    try {
      const res = await fetch('/api/parse-html', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          html,
          url: els.singleUrlInput.value.trim(),
          includeDetails: state.includeDetails,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error || '网页解析失败');
      }

      const product = json.data;
      if (!product.images || product.images.length === 0) {
        showAlert('未在该网页文件中识别到商品图片，请确认保存网页时选择「仅 HTML」或在商品详情页操作。', 'warning');
      }
      displayProduct(product);
      saveToHistory(product);
      els.resultsSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) {
      showAlert(err.message || '网页导入解析失败', 'error');
    } finally {
      setLoading(false);
    }
  }

  async function runSingleScrape(url) {
    setLoading(true, '正在智能解析商品与高清原图...');
    els.batchStrip.classList.add('hidden');
    els.storeResultsSection.classList.add('hidden');

    try {
      const res = await fetch('/api/scrape', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url,
          mode: state.scrapeMode,
          includeDetails: state.includeDetails,
        }),
      });
      const json = await res.json();

      if (!res.ok || !json.ok) {
        throw new Error(json.error || '采集失败，请检查链接');
      }

      const product = json.data;
      if (product.warning) showAlert(product.warning, 'warning');
      if (!product.images || product.images.length === 0) {
        showAlert(
          '页面访问成功但未识别到产品图。如果是动态渲染页面，请尝试切换为「浏览器渲染」模式重试。',
          'warning'
        );
      }

      displayProduct(product);
      saveToHistory(product);
      els.resultsSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) {
      showAlert(err.message || '采集出错，请重试', 'error');
    } finally {
      setLoading(false);
    }
  }

  async function runBatchScrape(urls) {
    setLoading(true, `正在批量采集 ${Math.min(urls.length, 20)} 条商品链接...`);
    els.storeResultsSection.classList.add('hidden');

    try {
      const res = await fetch('/api/scrape-batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          urls,
          mode: state.scrapeMode,
          includeDetails: state.includeDetails,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error || '批量采集失败');
      }

      state.batchResults = json.results || [];
      const successItems = state.batchResults.filter((r) => r.ok && r.data?.images?.length > 0);
      const totalImgs = successItems.reduce((sum, r) => sum + r.data.images.length, 0);

      els.batchSummaryText.textContent = `批量完成：成功 ${successItems.length} / ${state.batchResults.length} 个商品，共采集 ${totalImgs} 张产品图`;
      els.batchStrip.classList.remove('hidden');

      renderBatchTabs();
      const firstOkIdx = state.batchResults.findIndex((r) => r.ok);
      if (firstOkIdx !== -1) {
        selectBatchTab(firstOkIdx);
      } else {
        els.resultsSection.classList.add('hidden');
        showAlert('所有链接均未能成功提取图片，请尝试切换「浏览器渲染」模式重试。', 'error');
      }

      successItems.forEach((item) => saveToHistory(item.data));
      els.batchStrip.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) {
      showAlert(err.message || '批量采集失败', 'error');
    } finally {
      setLoading(false);
    }
  }

  function renderBatchTabs() {
    els.batchTabs.innerHTML = '';
    state.batchResults.forEach((item, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `batch-tab-btn${idx === state.activeBatchIndex ? ' active' : ''}${
        item.ok ? '' : ' failed'
      }`;
      btn.textContent = item.ok
        ? `${idx + 1}. ${item.data.title || '商品'} (${item.data.images.length}图)`
        : `${idx + 1}. 失败: ${item.inputUrl}`;
      btn.title = item.ok ? item.data.title : item.error;
      btn.addEventListener('click', () => {
        if (!item.ok) {
          showAlert(`第 ${idx + 1} 条采集失败：${item.error}`, 'error');
          return;
        }
        showAlert('');
        selectBatchTab(idx);
      });
      els.batchTabs.appendChild(btn);
    });
  }

  function selectBatchTab(idx) {
    state.activeBatchIndex = idx;
    renderBatchTabs();
    const item = state.batchResults[idx];
    if (item && item.ok) {
      displayProduct(item.data);
    }
  }

  async function runStoreScrape(url, limit) {
    setLoading(true, '正在扫描 Shopify 店铺商品列表...');
    els.batchStrip.classList.add('hidden');
    els.resultsSection.classList.add('hidden');

    try {
      const res = await fetch('/api/scrape-store', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url, limit }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error || '整店扫描失败');
      }

      state.storeData = json.data;
      state.selectedStoreProductIds = new Set(json.data.products.map((p) => String(p.id)));
      renderStoreProducts();
      els.storeResultsSection.classList.remove('hidden');
      els.storeResultsSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) {
      showAlert(err.message || '整店扫描失败', 'error');
    } finally {
      setLoading(false);
    }
  }

  function renderStoreProducts() {
    if (!state.storeData) return;
    const { storeOrigin, products } = state.storeData;
    els.storeTitle.textContent = storeOrigin.replace(/^https?:\/\//, '');
    els.storeSubtitle.textContent = `已扫描 ${products.length} 款商品`;
    els.storeProductsGrid.innerHTML = '';

    products.forEach((prod) => {
      const pid = String(prod.id);
      const isSelected = state.selectedStoreProductIds.has(pid);
      const card = document.createElement('div');
      card.className = `store-product-card${isSelected ? ' selected' : ''}`;
      card.innerHTML = `
        <div class="image-stage">
          <span class="cat-badge">${prod.imageCount} 张图</span>
          <span class="select-check">✓</span>
          <img src="${prod.cover ? proxyUrl(prod.cover, prod.url) : ''}" loading="lazy" alt="" />
        </div>
        <div class="store-card-body">
          <div class="store-card-title">${escapeHtml(prod.title)}</div>
          <div class="store-card-meta">
            <span>${escapeHtml(prod.price || '')}</span>
            <span>${escapeHtml(prod.vendor || '')}</span>
          </div>
          <div class="store-card-actions">
            <button type="button" class="outline-btn inspect-btn">查看该款全部图</button>
          </div>
        </div>
      `;

      card.querySelector('.image-stage').addEventListener('click', () => {
        if (state.selectedStoreProductIds.has(pid)) {
          state.selectedStoreProductIds.delete(pid);
        } else {
          state.selectedStoreProductIds.add(pid);
        }
        card.classList.toggle('selected');
        updateStoreSelectionLabel();
      });

      card.querySelector('.inspect-btn').addEventListener('click', async () => {
        await runSingleScrape(prod.url);
      });

      els.storeProductsGrid.appendChild(card);
    });

    updateStoreSelectionLabel();
  }

  function updateStoreSelectionLabel() {
    if (!state.storeData) return;
    const selectedProds = state.storeData.products.filter((p) =>
      state.selectedStoreProductIds.has(String(p.id))
    );
    const totalImgs = selectedProds.reduce((sum, p) => sum + p.images.length, 0);
    els.downloadSelectedStoreZipBtn.textContent = `打包下载所选 ${selectedProds.length} 款 (${totalImgs} 张图)`;
    els.downloadSelectedStoreZipBtn.disabled = totalImgs === 0;
  }

  els.selectAllStoreProductsBtn.addEventListener('click', () => {
    if (!state.storeData) return;
    const allSelected = state.selectedStoreProductIds.size === state.storeData.products.length;
    if (allSelected) {
      state.selectedStoreProductIds.clear();
    } else {
      state.selectedStoreProductIds = new Set(state.storeData.products.map((p) => String(p.id)));
    }
    renderStoreProducts();
  });

  els.downloadSelectedStoreZipBtn.addEventListener('click', async () => {
    if (!state.storeData) return;
    const selectedProds = state.storeData.products.filter((p) =>
      state.selectedStoreProductIds.has(String(p.id))
    );
    const images = [];
    selectedProds.forEach((p) => {
      p.images.forEach((img) => {
        images.push({
          url: img.url,
          category: p.handle || 'product',
          variant: '',
        });
      });
    });
    await downloadImagesAsZip(
      `${state.storeData.storeOrigin.replace(/^https?:\/\//, '')}_store`,
      images,
      state.storeData.storeOrigin
    );
  });

  // --- Product Display & Filtering ---
  function displayProduct(product) {
    state.currentProduct = product;
    state.activeCategory = 'all';
    state.minSize = 0;
    state.dimensions = {};
    state.selectedIds = new Set((product.images || []).map((i) => i.id));
    els.sizeFilterSelect.value = '0';

    // Populate summary card
    const firstImg = product.images?.[0];
    els.summaryThumb.onerror = () => {
      if (firstImg && !els.summaryThumb.dataset.directTried) {
        els.summaryThumb.dataset.directTried = '1';
        els.summaryThumb.referrerPolicy = 'no-referrer';
        els.summaryThumb.src = firstImg.url;
      }
    };
    delete els.summaryThumb.dataset.directTried;
    els.summaryThumb.src = firstImg ? proxyUrl(firstImg.url, product.url) : '';
    els.summaryPlatform.textContent = product.platform?.zhName || product.platform?.name || '独立站';
    els.summaryPlatform.style.background = product.platform?.color || '#141416';
    els.summaryPrice.textContent = product.price || '';
    els.summaryMethod.textContent = methodLabel(product.method);
    els.summaryDuration.textContent = product.durationMs ? `${(product.durationMs / 1000).toFixed(1)}s` : '';
    els.summaryTitle.textContent = product.title || '未命名商品';
    els.summaryDesc.textContent = product.description || product.url;
    els.summaryUrl.href = product.url;

    // Counts
    els.cntAll.textContent = product.stats?.total ?? product.images.length;
    els.cntMain.textContent = product.stats?.main ?? 0;
    els.cntSku.textContent = product.stats?.sku ?? 0;
    els.cntDetail.textContent = product.stats?.detail ?? 0;

    document.querySelectorAll('#categoryTabs .cat-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.cat === 'all');
    });

    els.resultsSection.classList.remove('hidden');
    renderImageGrid();
  }

  function getFilteredImages() {
    if (!state.currentProduct) return [];
    return state.currentProduct.images.filter((img) => {
      if (state.activeCategory !== 'all' && img.category !== state.activeCategory) {
        return false;
      }
      if (state.minSize > 0) {
        const dim = state.dimensions[img.id];
        const maxSide = dim ? Math.max(dim.w, dim.h) : Math.max(img.width || 0, img.height || 0);
        if (maxSide > 0 && maxSide < state.minSize) return false;
      }
      return true;
    });
  }

  function renderImageGrid() {
    const list = getFilteredImages();
    els.imageGrid.innerHTML = '';
    els.emptyGridState.classList.toggle('hidden', list.length > 0);

    const referer = state.currentProduct?.url || '';

    list.forEach((img, idx) => {
      const selected = state.selectedIds.has(img.id);
      const card = document.createElement('div');
      card.className = `image-card${selected ? ' selected' : ''}`;
      card.dataset.id = img.id;

      const knownDim = state.dimensions[img.id];
      const dimText =
        knownDim && knownDim.w > 0
          ? `${knownDim.w} × ${knownDim.h}`
          : img.width && img.height
          ? `${img.width} × ${img.height}`
          : '';

      card.innerHTML = `
        <div class="image-stage">
          <span class="cat-badge ${img.category}">${categoryLabel(img.category)}</span>
          <span class="select-check">✓</span>
          <img src="${proxyUrl(img.url, referer)}" loading="lazy" alt="${escapeHtml(img.alt || '')}" />
          <span class="res-badge${dimText ? '' : ' hidden'}">${dimText}</span>
          <div class="card-hover-actions">
            <button type="button" class="mini-action-btn act-zoom">放大</button>
            <button type="button" class="mini-action-btn act-dl">下载</button>
            <button type="button" class="mini-action-btn act-copy">链接</button>
          </div>
        </div>
        <div class="image-caption" title="${escapeHtml(img.variant || img.alt || img.url)}">
          ${escapeHtml(img.variant || `#${idx + 1} ${categoryLabel(img.category)}`)}
        </div>
      `;

      const imgEl = card.querySelector('img');
      const resBadge = card.querySelector('.res-badge');

      imgEl.addEventListener('load', () => {
        if (imgEl.naturalWidth > 0) {
          const w = imgEl.naturalWidth;
          const h = imgEl.naturalHeight;
          state.dimensions[img.id] = { w, h };
          resBadge.textContent = `${w} × ${h}`;
          resBadge.classList.remove('hidden');

          // Auto-uncheck tiny UI icons (< 160px on either side) so they aren't bundled by mistake
          if (w < 160 || h < 160) {
            state.selectedIds.delete(img.id);
            card.classList.remove('selected');
            updateSelectionUi();
          }

          if (state.minSize > 0 && Math.max(w, h) < state.minSize) {
            card.classList.add('hidden');
            updateSelectionUi();
          }
        }
      });

      imgEl.addEventListener('error', () => {
        // Fallback 1: load directly in user's browser (works when browser has system proxy for Etsy/Shopify/Amazon)
        if (!imgEl.dataset.directTried) {
          imgEl.dataset.directTried = '1';
          imgEl.referrerPolicy = 'no-referrer';
          imgEl.src = img.url;
        } else if (img.originalUrl && img.originalUrl !== img.url && !imgEl.dataset.fallbackTried) {
          imgEl.dataset.fallbackTried = '1';
          img.url = img.originalUrl;
          imgEl.src = img.originalUrl;
        } else {
          resBadge.textContent = '加载失败';
          resBadge.classList.remove('hidden');
        }
      });

      // Toggle select on card click
      card.addEventListener('click', (e) => {
        if (e.target.closest('.card-hover-actions')) return;
        if (state.selectedIds.has(img.id)) {
          state.selectedIds.delete(img.id);
        } else {
          state.selectedIds.add(img.id);
        }
        card.classList.toggle('selected');
        updateSelectionUi();
      });

      // Hover actions
      card.querySelector('.act-zoom').addEventListener('click', (e) => {
        e.stopPropagation();
        openLightbox(list, idx);
      });

      card.querySelector('.act-dl').addEventListener('click', (e) => {
        e.stopPropagation();
        downloadSingleImage(img, idx + 1, referer);
      });

      card.querySelector('.act-copy').addEventListener('click', async (e) => {
        e.stopPropagation();
        await copyText(img.url, '已复制高清原图链接');
      });

      els.imageGrid.appendChild(card);
    });

    updateSelectionUi();
  }

  function updateSelectionUi() {
    const visible = getFilteredImages();
    const visibleSelectedCount = visible.filter((i) => state.selectedIds.has(i.id)).length;
    const totalSelected = state.selectedIds.size;

    els.toggleSelectAllBtn.textContent =
      visible.length > 0 && visibleSelectedCount === visible.length ? '取消全选' : '全选当前';
    els.downloadZipLabel.textContent = `打包下载 ZIP (${totalSelected})`;
    els.downloadZipBtn.disabled = totalSelected === 0;
  }

  // Category & size filter events
  document.querySelectorAll('#categoryTabs .cat-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeCategory = btn.dataset.cat;
      document
        .querySelectorAll('#categoryTabs .cat-tab')
        .forEach((b) => b.classList.toggle('active', b === btn));
      renderImageGrid();
    });
  });

  els.sizeFilterSelect.addEventListener('change', (e) => {
    state.minSize = Number(e.target.value) || 0;
    renderImageGrid();
  });

  els.toggleSelectAllBtn.addEventListener('click', () => {
    const visible = getFilteredImages();
    const allSelected = visible.length > 0 && visible.every((i) => state.selectedIds.has(i.id));
    visible.forEach((i) => {
      if (allSelected) state.selectedIds.delete(i.id);
      else state.selectedIds.add(i.id);
    });
    renderImageGrid();
  });

  // --- Copy / Export / Download ---
  async function copyText(text, successMsg) {
    try {
      await navigator.clipboard.writeText(text);
      toast(successMsg);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      toast(successMsg);
    }
  }

  els.copyUrlsBtn.addEventListener('click', async () => {
    if (!state.currentProduct) return;
    const selected = state.currentProduct.images.filter((i) => state.selectedIds.has(i.id));
    const list = selected.length > 0 ? selected : state.currentProduct.images;
    await copyText(
      list.map((i) => i.url).join('\n'),
      `已复制 ${list.length} 条高清图片链接`
    );
  });

  function downloadSingleImage(img, index, referer) {
    const a = document.createElement('a');
    a.href = proxyUrl(img.url, referer);
    a.download = `${String(index).padStart(2, '0')}_${img.category || 'product'}.jpg`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    toast('已开始下载单张原图');
  }

  async function downloadImagesAsZip(title, images, referer = '') {
    if (!images || images.length === 0) {
      toast('请至少选择一张图片');
      return;
    }
    toast(`正在打包 ${images.length} 张高清原图，请稍候...`);
    els.downloadZipBtn.disabled = true;

    try {
      const res = await fetch('/api/download-zip', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, images, referer }),
      });

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || '打包失败');
      }

      const blob = await res.blob();
      const dlUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = dlUrl;
      a.download = `${(title || 'product_images').replace(/[<>:"/\\|?*]/g, '_').slice(0, 50)}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(dlUrl), 10000);
      toast(`已下载 ZIP 压缩包 (${images.length} 张图)`);
    } catch (err) {
      toast(`打包下载失败：${err.message}`);
    } finally {
      updateSelectionUi();
    }
  }

  els.downloadZipBtn.addEventListener('click', async () => {
    if (!state.currentProduct) return;
    const selected = state.currentProduct.images.filter((i) => state.selectedIds.has(i.id));
    await downloadImagesAsZip(state.currentProduct.title, selected, state.currentProduct.url);
  });

  function buildCsv(products) {
    const header = ['平台', '商品标题', '价格', '品牌/店铺', '商品链接', '图片总数', '主图链接列表', '全部图片链接'];
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = [header.map(esc).join(',')];

    for (const p of products) {
      const mainUrls = (p.images || []).filter((i) => i.category === 'main').map((i) => i.url);
      const allUrls = (p.images || []).map((i) => i.url);
      rows.push(
        [
          p.platform?.zhName || p.platform?.name || '',
          p.title || '',
          p.price || '',
          p.brand || '',
          p.url || '',
          allUrls.length,
          mainUrls.join(' | '),
          allUrls.join(' | '),
        ]
          .map(esc)
          .join(',')
      );
    }
    return '\uFEFF' + rows.join('\n');
  }

  function triggerCsvDownload(filename, csvContent) {
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    toast('已导出商品数据 CSV');
  }

  els.exportCsvBtn.addEventListener('click', () => {
    if (!state.currentProduct) return;
    const csv = buildCsv([state.currentProduct]);
    triggerCsvDownload(`product_${Date.now()}.csv`, csv);
  });

  els.exportBatchCsvBtn.addEventListener('click', () => {
    const products = state.batchResults.filter((r) => r.ok && r.data).map((r) => r.data);
    if (products.length === 0) return;
    triggerCsvDownload(`batch_products_${Date.now()}.csv`, buildCsv(products));
  });

  els.downloadBatchZipBtn.addEventListener('click', async () => {
    const allImages = [];
    state.batchResults.forEach((r, pIdx) => {
      if (!r.ok || !r.data) return;
      (r.data.images || []).forEach((img) => {
        allImages.push({
          url: img.url,
          category: `P${pIdx + 1}_${img.category}`,
          variant: img.variant || '',
        });
      });
    });
    await downloadImagesAsZip(`batch_products_${Date.now()}`, allImages, '');
  });

  // --- Lightbox ---
  function openLightbox(list, index) {
    state.lightboxList = list;
    state.lightboxIndex = index;
    updateLightbox();
    els.lightbox.classList.remove('hidden');
  }

  function updateLightbox() {
    const img = state.lightboxList[state.lightboxIndex];
    if (!img) return;
    const referer = state.currentProduct?.url || '';
    els.lightboxImg.src = proxyUrl(img.url, referer);
    const dim = state.dimensions[img.id];
    const dimPart = dim ? ` · ${dim.w} × ${dim.h}` : '';
    const variantPart = img.variant ? ` · ${img.variant}` : '';
    els.lightboxMeta.textContent = `${state.lightboxIndex + 1} / ${state.lightboxList.length} · ${categoryLabel(
      img.category
    )}${variantPart}${dimPart}`;
  }

  function closeLightbox() {
    els.lightbox.classList.add('hidden');
  }

  els.lightboxClose.addEventListener('click', closeLightbox);
  els.lightbox.addEventListener('click', (e) => {
    if (e.target === els.lightbox) closeLightbox();
  });
  els.lightboxPrev.addEventListener('click', () => {
    state.lightboxIndex = (state.lightboxIndex - 1 + state.lightboxList.length) % state.lightboxList.length;
    updateLightbox();
  });
  els.lightboxNext.addEventListener('click', () => {
    state.lightboxIndex = (state.lightboxIndex + 1) % state.lightboxList.length;
    updateLightbox();
  });
  els.lightboxCopyBtn.addEventListener('click', async () => {
    const img = state.lightboxList[state.lightboxIndex];
    if (img) await copyText(img.url, '已复制高清原图链接');
  });
  els.lightboxDownloadBtn.addEventListener('click', () => {
    const img = state.lightboxList[state.lightboxIndex];
    if (img) downloadSingleImage(img, state.lightboxIndex + 1, state.currentProduct?.url || '');
  });

  document.addEventListener('keydown', (e) => {
    if (els.lightbox.classList.contains('hidden')) return;
    if (e.key === 'Escape') closeLightbox();
    if (e.key === 'ArrowLeft') els.lightboxPrev.click();
    if (e.key === 'ArrowRight') els.lightboxNext.click();
  });

  // --- History Drawer ---
  function renderHistory() {
    els.historyCount.textContent = state.history.length;
    if (state.history.length === 0) {
      els.historyList.innerHTML = '<div class="empty-state">暂无采集历史记录</div>';
      return;
    }
    els.historyList.innerHTML = '';
    state.history.forEach((item) => {
      const div = document.createElement('div');
      div.className = 'history-item';
      div.innerHTML = `
        <img class="history-thumb" src="${item.cover ? proxyUrl(item.cover, item.url) : ''}" alt="" />
        <div class="history-info">
          <div class="history-title">${escapeHtml(item.title || item.url)}</div>
          <div class="history-sub">${escapeHtml(item.platform?.zhName || '独立站')} · ${item.count} 张图 · ${new Date(
        item.savedAt
      ).toLocaleString()}</div>
        </div>
      `;
      div.addEventListener('click', () => {
        if (item.data) {
          displayProduct(item.data);
          closeHistory();
          els.resultsSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      });
      els.historyList.appendChild(div);
    });
  }

  function openHistory() {
    renderHistory();
    els.historyBackdrop.classList.remove('hidden');
    els.historyDrawer.classList.remove('hidden');
  }

  function closeHistory() {
    els.historyBackdrop.classList.add('hidden');
    els.historyDrawer.classList.add('hidden');
  }

  els.openHistoryBtn.addEventListener('click', openHistory);
  els.closeHistoryBtn.addEventListener('click', closeHistory);
  els.historyBackdrop.addEventListener('click', closeHistory);
  els.clearHistoryBtn.addEventListener('click', () => {
    state.history = [];
    localStorage.removeItem(HISTORY_KEY);
    renderHistory();
    toast('已清空采集历史');
  });

  // --- More Platforms Modal ---
  els.morePlatformsBtn.addEventListener('click', () => {
    els.platformsModal.classList.remove('hidden');
  });
  els.closePlatformsModal.addEventListener('click', () => {
    els.platformsModal.classList.add('hidden');
  });
  els.platformsModal.addEventListener('click', (e) => {
    if (e.target === els.platformsModal) els.platformsModal.classList.add('hidden');
  });

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // Init
  syncPasteButtonVisibility();
  checkHealth();
  renderHistory();
})();

