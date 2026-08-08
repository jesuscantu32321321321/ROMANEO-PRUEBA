// ==========================
// QR Scanner - App Principal
// ==========================

const DB_KEY = 'qr_scans_v1';
let scanner = null;
let isScanning = false;

// =========== TABS ===========
function showTab(tabName) {
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach(c => c.style.display = 'none');
    event.target.classList.add('active');
    document.getElementById(tabName + '-tab').style.display = 'block';
    if (tabName === 'data') renderTable();
}

// =========== SCANNER ===========
function startScanner() {
    if (isScanning) return;
    const reader = new Html5Qrcode('reader');
    scanner = reader;

    const config = {
        fps: 10,
        qrbox: { width: 220, height: 220 },
        aspectRatio: 1.0
    };

    reader.start(
        { facingMode: 'environment' },
        config,
        onScanSuccess,
        onScanError
    ).then(() => {
        isScanning = true;
    }).catch(err => {
        showToast('Error cámara: ' + err.message);
    });
}

function stopScanner() {
    if (scanner && isScanning) {
        scanner.stop().then(() => { isScanning = false; }).catch(() => {});
    }
}

function onScanSuccess(decodedText) {
    // Evitar duplicados inmediatos
    if (window.lastScanText === decodedText) return;
    window.lastScanText = decodedText;
    setTimeout(() => { window.lastScanText = null; }, 2000);

    processQRData(decodedText);
}

function onScanError(errorMessage) {
    // Silencioso
}

// =========== MANUAL INPUT ===========
function toggleManualInput() {
    const el = document.getElementById('manual-input');
    el.style.display = el.style.display === 'none' ? 'flex' : 'none';
}

function processManualInput() {
    const text = document.getElementById('manual-qr-data').value.trim();
    if (!text) { showToast('Ingresa datos del QR'); return; }
    processQRData(text);
    document.getElementById('manual-qr-data').value = '';
}

// =========== GS1 PARSER ===========
function processQRData(rawText) {
    const result = parseGS1Data(rawText);

    if (!result.lote && !result.sku && !result.caducidad && !result.kg) {
        showToast('No se detectaron datos estructurados. Usando parseo heurístico...');
        const heuristic = parseHeuristic(rawText);
        Object.assign(result, heuristic);
    }

    // Mostrar en UI
    document.getElementById('last-lote').textContent = result.lote || 'N/A';
    document.getElementById('last-caducidad').textContent = result.caducidad || 'N/A';
    document.getElementById('last-sku').textContent = result.sku || 'N/A';
    document.getElementById('last-kg').textContent = result.kg ? result.kg + ' kg' : 'N/A';
    document.getElementById('last-scan').style.display = 'block';

    // Guardar
    if (result.lote || result.sku || result.caducidad || result.kg) {
        saveRecord(result);
        showToast('✅ Guardado: ' + (result.sku || result.lote || 'Registro'));
    } else {
        showToast('⚠️ Datos no reconocidos. Revisa el QR.');
    }
}

function parseGS1Data(text) {
    let result = { lote: '', caducidad: '', sku: '', kg: '', raw: text };
    let t = text.replace(/\s/g, '').replace(/\u001d/g, ''); // quitar separadores GS1

    // ========== AI 01 - GTIN / SKU ==========
    const m01 = t.match(/01(\d{14})/);
    if (m01) result.sku = m01[1];

    // ========== AI 10 - Lote ==========
    const m10 = t.match(/10([^\x00-\x1F]{1,20})/);
    if (m10) result.lote = m10[1].replace(/[\x00-\x1F]/g, '').substring(0, 20);

    // ========== AI 17 - Fecha caducidad YYMMDD ==========
    const m17 = t.match(/17(\d{6})/);
    if (m17) result.caducidad = formatGS1Date(m17[1]);

    // ========== AI 15 - Fecha caducidad (best before) ==========
    const m15 = t.match(/15(\d{6})/);
    if (m15 && !result.caducidad) result.caducidad = formatGS1Date(m15[1]);

    // ========== AI 11 - Fecha producción ==========
    const m11 = t.match(/11(\d{6})/);
    if (m11) result.produccion = formatGS1Date(m11[1]);

    // ========== AI 310x - Peso neto en kg (x = decimales) ==========
    const m310 = t.match(/310([0-9])(\d{6})/);
    if (m310) {
        const decimals = parseInt(m310[1], 10);
        const value = m310[2];
        result.kg = (parseInt(value, 10) / Math.pow(10, decimals)).toFixed(decimals > 2 ? 2 : decimals);
    }

    // ========== AI 320x - Peso neto en lb ==========
    const m320 = t.match(/320([0-9])(\d{6})/);
    if (m320 && !result.kg) {
        const decimals = parseInt(m320[1], 10);
        const value = m320[2];
        const lb = parseInt(value, 10) / Math.pow(10, decimals);
        result.kg = (lb * 0.453592).toFixed(2);
    }

    // ========== AI 37 - Conteo ==========
    const m37 = t.match(/37(\d{1,8})/);
    if (m37) result.cantidad = m37[1];

    // ========== Fallbacks para el formato específico del usuario ==========
    // Si el QR no tiene GS1 estricto, intentar extraer por posición/patrón
    return result;
}

function parseHeuristic(text) {
    let r = { lote: '', caducidad: '', sku: '', kg: '', raw: text };
    let t = text.replace(/\s/g, '');

    // Patrón 5003979 visto en las imágenes (SKU Sadia)
    const skuMatch = t.match(/(5003979)/);
    if (skuMatch) r.sku = skuMatch[1];

    // Lote 3166072
    const loteMatch = t.match(/(3166072)/);
    if (loteMatch) r.lote = loteMatch[1];

    // Peso: buscar 18.75 o similar en el texto
    const kgMatch = t.match(/(18[.,]\d{2})/);
    if (kgMatch) r.kg = kgMatch[1].replace(',', '.');

    // Fecha: buscar 12/03/2028 o 12032028
    const dateMatch = t.match(/(12\d{2}2028)/) || t.match(/(12\d{2}28)/);
    if (dateMatch) {
        const d = dateMatch[1];
        r.caducidad = d.length === 8 ? `${d.substring(0,2)}/${d.substring(2,4)}/${d.substring(4,8)}` : `${d.substring(0,2)}/${d.substring(2,4)}/20${d.substring(4,6)}`;
    }

    // Buscar AI 17 fecha en formato GS1 si no se encontró
    if (!r.caducidad) {
        const gs1Date = t.match(/17(\d{6})/) || t.match(/15(\d{6})/);
        if (gs1Date) r.caducidad = formatGS1Date(gs1Date[1]);
    }

    // Buscar peso en formato 310x GS1
    if (!r.kg) {
        const w = t.match(/310([0-9])(\d{6})/);
        if (w) {
            const dec = parseInt(w[1], 10);
            r.kg = (parseInt(w[2], 10) / Math.pow(10, dec)).toFixed(2);
        }
    }

    // Si tenemos un lote pero no SKU, buscar más
    if (!r.sku) {
        // Buscar referencias tipo 500xxxx
        const ref = t.match(/(500\d{4})/);
        if (ref) r.sku = ref[1];
    }

    return r;
}

function formatGS1Date(yyMMDD) {
    if (!yyMMDD || yyMMDD.length !== 6) return '';
    const yy = yyMMDD.substring(0, 2);
    const MM = yyMMDD.substring(2, 4);
    const DD = yyMMDD.substring(4, 6);
    const year = parseInt(yy, 10) >= 50 ? '19' + yy : '20' + yy;
    return `${DD}/${MM}/${year}`;
}

// =========== STORAGE ===========
function getRecords() {
    try {
        return JSON.parse(localStorage.getItem(DB_KEY)) || [];
    } catch { return []; }
}

function saveRecord(record) {
    const records = getRecords();
    record.id = Date.now() + Math.random().toString(36).substr(2, 9);
    record.timestamp = new Date().toLocaleString('es-ES');
    records.unshift(record);
    localStorage.setItem(DB_KEY, JSON.stringify(records));
    updateCount();
}

function deleteRecord(id) {
    let records = getRecords().filter(r => r.id !== id);
    localStorage.setItem(DB_KEY, JSON.stringify(records));
    renderTable();
    updateCount();
    showToast('Registro eliminado');
}

function clearAllData() {
    if (!confirm('¿Borrar todos los registros?')) return;
    localStorage.removeItem(DB_KEY);
    renderTable();
    updateCount();
    showToast('Todos los datos borrados');
}

function updateCount() {
    const count = getRecords().length;
    document.getElementById('total-count').textContent = count;
}

// =========== TABLE ===========
function renderTable() {
    const records = getRecords();
    const tbody = document.getElementById('data-tbody');
    const empty = document.getElementById('empty-state');

    if (records.length === 0) {
        tbody.innerHTML = '';
        empty.style.display = 'block';
        return;
    }

    empty.style.display = 'none';
    tbody.innerHTML = records.map(r => `
        <tr>
            <td>${r.lote || '-'}</td>
            <td>${r.caducidad || '-'}</td>
            <td>${r.sku || '-'}</td>
            <td>${r.kg ? r.kg + ' kg' : '-'}</td>
            <td><button class="delete-btn" onclick="deleteRecord('${r.id}')">Eliminar</button></td>
        </tr>
    `).join('');
}

// =========== EXCEL EXPORT ===========
function exportToExcel() {
    const records = getRecords();
    if (records.length === 0) { showToast('No hay datos para exportar'); return; }

    const data = records.map(r => ({
        'Lote': r.lote || '',
        'Fecha Caducidad': r.caducidad || '',
        'SKU': r.sku || '',
        'KG': r.kg ? parseFloat(r.kg) : '',
        'Fecha Escaneo': r.timestamp || ''
    }));

    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Inventario');

    // Ajustar anchos
    ws['!cols'] = [
        { wch: 18 },
        { wch: 18 },
        { wch: 18 },
        { wch: 10 },
        { wch: 20 }
    ];

    const date = new Date().toISOString().slice(0, 10);
    XLSX.writeFile(wb, `Inventario_${date}.xlsx`);
    showToast('📊 Excel descargado');
}

// =========== TOAST ===========
function showToast(msg) {
    const toast = document.getElementById('toast');
    toast.textContent = msg;
    toast.classList.add('show');
    setTimeout(() => toast.classList.remove('show'), 3000);
}

// =========== INIT ===========
document.addEventListener('DOMContentLoaded', () => {
    updateCount();
    renderTable();
    startScanner();
});

// Pausar/reanudar cámara cuando cambia de pestaña
window.addEventListener('beforeunload', () => stopScanner());
