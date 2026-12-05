import { PrismaClient } from '@prisma/client';
import { GoogleGenAI } from '@google/genai';

const prisma = new PrismaClient();

// --- UTILIDADES DE FECHA EN HORA DE PERÚ (UTC-5, evita desfase en Render después de las 7 PM) ---
const obtenerInicioDiaPeruUTC = (diasAtras = 0) => {
  const ahoraPeru = new Date(Date.now() - 5 * 3600000);
  return new Date(
    Date.UTC(
      ahoraPeru.getUTCFullYear(),
      ahoraPeru.getUTCMonth(),
      ahoraPeru.getUTCDate() - diasAtras,
      5, 0, 0, 0
    )
  );
};

const obtenerInicioMesPeruUTC = () => {
  const ahoraPeru = new Date(Date.now() - 5 * 3600000);
  return new Date(
    Date.UTC(ahoraPeru.getUTCFullYear(), ahoraPeru.getUTCMonth(), 1, 5, 0, 0, 0)
  );
};

// --- UTILIDADES DE TOLERANCIA ORTOGRÁFICA Y FONÉTICA (ESPAÑOL PERÚ) ---
const normalizarFonetico = (texto = '') => {
  return texto
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/(.)\1+/g, '$1')
    .replace(/(?<!c)h/g, '')
    .replace(/v/g, 'b')
    .replace(/qu(?=[ei])/g, 'k')
    .replace(/z/g, 's')
    .replace(/c(?=[ei])/g, 's')
    .replace(/c(?!h)/g, 'k')
    .replace(/y(?=\s|$)/g, 'i')
    .replace(/\s+/g, ' ')
    .trim();
};

const distanciaLevenshtein = (a, b) => {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  const fila = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = i - 1;
    fila[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const temp = fila[j];
      const costo = a[i - 1] === b[j - 1] ? 0 : 1;
      fila[j] = Math.min(fila[j] + 1, fila[j - 1] + 1, prev + costo);
      prev = temp;
    }
  }
  return fila[b.length];
};

const coincideConKeywords = (textoNormalizado, tokens, keywords) => {
  for (const kwRaw of keywords) {
    const kw = normalizarFonetico(kwRaw);
    if (!kw) continue;

    if (kw.includes(' ')) {
      if (textoNormalizado.includes(kw)) return true;
      continue;
    }

    for (const token of tokens) {
      if (token === kw) return true;
      if (token.length >= 4 && kw.length >= 5) {
        if (kw.startsWith(token) || token.startsWith(kw)) return true;
      }
      if (token.length >= 5 && kw.length >= 5) {
        const maxDist = token.length >= 8 && kw.length >= 8 ? 2 : 1;
        if (Math.abs(token.length - kw.length) <= maxDist && distanciaLevenshtein(token, kw) <= maxDist) {
          return true;
        }
      }
    }
  }
  return false;
};

const MENSAJE_FUERA_DE_TEMA =
  'No puedo responder a esa pregunta, ya que solo estoy programado para ayudarte con las ventas, el inventario y las finanzas de tu negocio.';

const PALABRAS_PROHIBIDAS = [
  'futbol', 'mundial', 'goleador', 'deporte', 'partido', 'messi', 'cristiano', 'alianza', 'universitario',
  'politica', 'presidente', 'congreso', 'elecciones', 'votar', 'alcalde',
  'chiste', 'broma', 'poema', 'cancion', 'pelicula', 'anime', 'juego', 'minecraft',
  'receta', 'cocinar', 'clima', 'religion', 'dios', 'horoscopo', 'novia', 'amor', 'capital de'
];

const PALABRAS_NEGOCIO = [
  'venta', 'vendi', 'vender', 'semana', 'mes', 'hoy', 'ayer', 'ingreso', 'ganancia', 'ganar', 'rentable', 'margen', 'utilidad',
  'producto', 'mercaderia', 'stock', 'inventario', 'comprar', 'compra', 'pedido', 'proveedor', 'abastecer', 'falta', 'agotado',
  'precio', 'cuesta', 'vale', 'cuanto', 'queda', 'quedan', 'tengo', 'hay', 'estancado', 'rotacion', 'lento', 'parado',
  'merma', 'perdida', 'danado', 'roto', 'vendedor', 'cajero', 'ayudante', 'empleado', 'personal', 'quien',
  'telefono', 'numero', 'llamar', 'contacto', 'whatsapp', 'ruc',
  'fiado', 'fiao', 'deuda', 'debe', 'deben', 'vecino', 'cliente', 'cobrar', 'caja', 'saldo', 'capital', 'dinero', 'plata', 'soles',
  'yape', 'plin', 'efectivo', 'transferencia', 'boleta', 'factura', 'ticket', 'gasto', 'egreso', 'retiro',
  'vencer', 'vence', 'vencido', 'vencimiento', 'caducar', 'caduca', 'caducado', 'expira', 'lote', 'lotes', 'malograr',
  'bodega', 'tienda', 'negocio', 'resumen', 'balance', 'yendo', 'como fue', 'como vamos', 'como voy', 'comparar', 'recomendacion', 'consejo',
  'hola', 'buenos dias', 'buenas tardes', 'buenas noches', 'ayuda', 'si', 'claro', 'dale', 'muestrame', 'dime', 'detalla', 'mas'
];

// Extrae texto de forma segura desde la respuesta oficial de Interactions API
const extraerTextoInteraccion = (interaction) => {
  if (!interaction) return '';
  if (typeof interaction.output_text === 'string' && interaction.output_text.trim()) {
    return interaction.output_text.trim();
  }
  if (Array.isArray(interaction.steps)) {
    const fragmentos = [];
    for (const step of interaction.steps) {
      if (step?.type === 'model_output' && Array.isArray(step.content)) {
        for (const bloque of step.content) {
          if (bloque?.type === 'text' && typeof bloque.text === 'string') {
            fragmentos.push(bloque.text);
          }
        }
      }
    }
    return fragmentos.join('\n').trim();
  }
  return '';
};

const conTimeout = (promesa, ms) =>
  Promise.race([
    promesa,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error(`Timeout de ${ms}ms excedido`)), ms)
    )
  ]);

const desgloseDesdeGrupos = (grupos = []) => {
  const totales = { EFECTIVO: 0, YAPE_PLIN: 0, TRANSFERENCIA: 0, FIADO: 0 };
  let cantidadTotal = 0;
  let montoTotal = 0;

  for (const g of grupos) {
    const monto = Number(g._sum?.total || 0);
    const cant = Number(g._count?.id || 0);
    cantidadTotal += cant;
    montoTotal += monto;
    if (totales[g.metodoPago] !== undefined) {
      totales[g.metodoPago] += monto;
    }
  }

  return {
    cantidadVentas: cantidadTotal,
    totalRecaudadoNum: montoTotal,
    totalRecaudado: `S/ ${montoTotal.toFixed(2)}`,
    porMedioPago: {
      efectivo: `S/ ${totales.EFECTIVO.toFixed(2)}`,
      yapePlin: `S/ ${totales.YAPE_PLIN.toFixed(2)}`,
      transferencia: `S/ ${totales.TRANSFERENCIA.toFixed(2)}`,
      fiado: `S/ ${totales.FIADO.toFixed(2)}`
    }
  };
};

// 1. Resumen rápido de alertas para mostrar en la cabecera de la burbuja IA (sin alertas extra de vencimiento)
export const obtenerResumenIA = async (req, res) => {
  const negocioId = req.user.negocioId;

  try {
    const [negocio, productos, fiadosPendientes] = await prisma.$transaction([
      prisma.negocio.findUnique({
        where: { id: negocioId },
        select: { nombre: true, saldoCaja: true }
      }),
      prisma.producto.findMany({
        where: { negocioId, estado: true },
        select: { id: true, nombre: true, stock: true, stockMinimo: true }
      }),
      prisma.cuentaPorCobrar.findMany({
        where: { estado: 'PENDIENTE', cliente: { negocioId } },
        select: { id: true, monto: true, fechaLimite: true }
      })
    ]);

    const productosStockCritico = productos.filter(p => p.stock <= (p.stockMinimo || 3));

    const inicioMananaPeru = obtenerInicioDiaPeruUTC(-1);
    const fiadosVencidos = fiadosPendientes.filter(f => {
      if (!f.fechaLimite) return false;
      return new Date(f.fechaLimite) < inicioMananaPeru;
    });

    res.json({
      saldoCaja: negocio?.saldoCaja || 0,
      cantidadStockCritico: productosStockCritico.length,
      cantidadFiadosVencidos: fiadosVencidos.length,
      totalPorCobrar: fiadosPendientes.reduce((acc, f) => acc + f.monto, 0)
    });
  } catch (error) {
    console.error('Error al obtener resumen IA:', error);
    res.status(500).json({ message: 'Error al obtener alertas del negocio.' });
  }
};

// MOTOR LÓGICO DE RESPALDO (Solo se activa si todos los modelos de Gemini fallan)
const generarAnalisisLocalInteligente = (preguntaRaw, datos) => {
  const textoNorm = normalizarFonetico(preguntaRaw);
  const tokens = textoNorm.split(' ').filter(Boolean);

  const contieneProhibida = coincideConKeywords(textoNorm, tokens, PALABRAS_PROHIBIDAS);
  const contieneNegocio = coincideConKeywords(textoNorm, tokens, PALABRAS_NEGOCIO);

  if (contieneProhibida || !contieneNegocio) {
    return MENSAJE_FUERA_DE_TEMA;
  }

  // 1. Control de vencimientos y lotes (≤ 15 días)
  if (coincideConKeywords(textoNorm, tokens, ['vencer', 'vence', 'vencido', 'vencimiento', 'caducar', 'caduca', 'caducado', 'expira', 'lote', 'lotes', 'malograr'])) {
    const vencidos = datos.lotesVencidos || [];
    const porVencer = datos.lotesPorVencer || [];

    if (vencidos.length === 0 && porVencer.length === 0) {
      return `✅ **¡Todo en orden en ${datos.nombreBodega}!** No tienes productos vencidos ni lotes que venzan en los próximos 15 días.\n\n¿Te gustaría revisar qué productos tienen stock bajo para planificar tu próxima compra?`;
    }

    let resp = `⏳ **Control de Vencimientos (${datos.nombreBodega}):**\n\n`;
    if (vencidos.length > 0) {
      resp += `🔴 **Lotes ya vencidos (${vencidos.length}):**\n`;
      vencidos.slice(0, 8).forEach(l => {
        resp += `• **${l.nombre}**: ${l.cantidad} un. (Venció el ${l.fecha} — ${l.detalleDias})\n`;
      });
      resp += '\n';
    }
    if (porVencer.length > 0) {
      resp += `🟠 **Próximos a vencer en 15 días o menos (${porVencer.length}):**\n`;
      porVencer.slice(0, 8).forEach(l => {
        resp += `• **${l.nombre}**: ${l.cantidad} un. (Vence el ${l.fecha} — ${l.detalleDias})\n`;
      });
    }
    resp += '\n💡 Te conviene dar de baja los vencidos por merma y poner los próximos a vencer en promoción rápida. ¿Quieres ver qué productos tienes con stock bajo para reponer?';
    return resp.trim();
  }

  // 2. Desempeño por vendedor / cajero
  if (coincideConKeywords(textoNorm, tokens, ['vendedor', 'cajero', 'ayudante', 'empleado', 'personal'])) {
    if (!datos.ventasPorVendedor || datos.ventasPorVendedor.length === 0) {
      return `Aún no hay ventas recientes registradas para comparar el desempeño por vendedor en **${datos.nombreBodega}**.`;
    }
    let resp = `👤 **Ventas Recientes por Vendedor (${datos.nombreBodega}):**\n\n`;
    datos.ventasPorVendedor.forEach(v => {
      resp += `• **${v.vendedor}**: ${v.cantidadVentas} venta(s) por **S/ ${v.totalVendido.toFixed(2)}**\n`;
    });
    resp += '\n¿Quieres que revisemos también cuáles fueron los productos más vendidos en este periodo?';
    return resp.trim();
  }

  // 3. Compras / Stock / Inventario / Proveedores
  if (coincideConKeywords(textoNorm, tokens, ['comprar', 'compra', 'stock', 'agotado', 'inventario', 'abastecer', 'pedir', 'pedido', 'falta', 'mercaderia', 'proveedor'])) {
    const criticos = datos.productosCriticos;
    const top = datos.rankingProductos.slice(0, 3);
    let resp = `📦 **Análisis de Inventario y Compras (${datos.nombreBodega}):**\n\n`;
    resp += `• **Capital disponible en caja:** S/ ${datos.saldoCaja.toFixed(2)}\n`;

    if (criticos.length > 0) {
      resp += `\n⚠️ **Productos urgentes por comprar (${criticos.length} con stock bajo):**\n`;
      criticos.slice(0, 6).forEach(p => {
        resp += `- **${p.nombre}**: Quedan **${p.stock} un.** (Mínimo: ${p.stockMinimo}) | Costo: S/ ${(p.precioCompra || 0).toFixed(2)} | Prov: ${p.proveedor?.nombre || 'Sin asignar'}\n`;
      });
    } else {
      resp += `\n✅ **Todo tu inventario supera el stock mínimo.** No tienes productos en riesgo de agotamiento inmediato.\n`;
    }

    if (top.length > 0) {
      resp += `\n🔥 **Productos de mayor rotación que te conviene priorizar:**\n`;
      top.forEach(t => {
        resp += `- **${t.nombre}**: ${t.unidadesVendidas} un. vendidas (S/ ${t.ingresosGenerados.toFixed(2)})\n`;
      });
    }
    resp += '\n¿Te muestro quiénes te deben fiado hoy para reforzar tu caja antes de hacer el pedido?';
    return resp.trim();
  }

  // 4. Fiados / Cuentas por cobrar
  if (coincideConKeywords(textoNorm, tokens, ['fiado', 'fiao', 'debe', 'deben', 'deuda', 'vecino', 'cobrar'])) {
    if (datos.fiados.length === 0) {
      return `✅ **¡Excelente noticia!** Actualmente no tienes ningún vecino con fiados pendientes en **${datos.nombreBodega}**.\n\n¿Deseas revisar el balance de ventas de esta semana?`;
    }
    const totalFiado = datos.fiados.reduce((acc, f) => acc + f.monto, 0);
    let resp = `📋 **Estado de Cuentas por Cobrar (Fiados):**\n\n`;
    resp += `Tienes **${datos.fiados.length} cuenta(s) pendiente(s)** por un total de **S/ ${totalFiado.toFixed(2)}**:\n\n`;
    datos.fiados.slice(0, 6).forEach(f => {
      const limite = f.fechaLimite ? new Date(f.fechaLimite).toLocaleDateString('es-PE') : 'Sin fecha';
      resp += `• **${f.cliente.nombre}**: Debe **S/ ${f.monto.toFixed(2)}** (Aviso programado: ${limite})\n`;
    });
    resp += '\n💡 Prioriza recordar por WhatsApp las cuentas con mayor monto o fecha vencida. ¿Quieres revisar tu saldo actual en caja?';
    return resp.trim();
  }

  // 5. Ganancia / Rentabilidad
  if (coincideConKeywords(textoNorm, tokens, ['ganancia', 'ganar', 'rentable', 'margen', 'utilidad'])) {
    if (datos.topRentables.length === 0) {
      return 'Aún no tienes productos con costo de compra registrado para calcular la ganancia unitaria.';
    }
    let resp = `💰 **Rentabilidad en ${datos.nombreBodega}:**\n\n`;
    if (datos.gananciaEstimadaSemana > 0) {
      resp += `• **Ganancia neta estimada (últimos 7 días):** S/ ${datos.gananciaEstimadaSemana.toFixed(2)}\n\n`;
    }
    resp += `**Productos con mayor margen unitario:**\n`;
    datos.topRentables.slice(0, 5).forEach(p => {
      resp += `• **${p.nombre}**: Ganas **S/ ${p.gananciaUnitaria.toFixed(2)}** por unidad (+${p.porcentajeMargen.toFixed(0)}%)\n`;
    });
    resp += '\n¿Te gustaría ver qué productos se venden menos para liberar capital?';
    return resp.trim();
  }

  // 6. Saludos o ayuda
  if (
    tokens.length <= 4 &&
    coincideConKeywords(textoNorm, tokens, ['hola', 'buenos dias', 'buenas tardes', 'buenas noches', 'ayuda'])
  ) {
    return `¡Hola! Soy **VendaIA**, el asesor de **${datos.nombreBodega}**.\n\nHoy tienes **S/ ${datos.saldoCaja.toFixed(2)}** en caja, **${datos.ventasHoyCount} venta(s)** registradas hoy y **${datos.productosCriticos.length} producto(s)** con stock crítico.\n\n¿Por dónde empezamos hoy? Podemos revisar ventas de la semana, ganancia real, vencimientos, fiados o qué mercadería reponer.`;
  }

  // 7. Por defecto: Balance general exacto de ventas y caja
  let resp = `📊 **Balance de ${datos.nombreBodega}:**\n\n`;
  resp += `• **Ventas de Hoy:** ${datos.ventasHoyCount} operación(es) por **S/ ${datos.totalHoy.toFixed(2)}**\n`;
  resp += `• **Últimos 7 días (Semana):** ${datos.ventasSemanaCount} venta(s) por **S/ ${datos.totalSemana.toFixed(2)}**\n`;
  resp += `• **Acumulado del Mes:** ${datos.ventasMesCount} venta(s) por **S/ ${datos.totalMes.toFixed(2)}**\n`;
  resp += `• **Capital actual en Caja:** **S/ ${datos.saldoCaja.toFixed(2)}**\n`;

  if (datos.rankingProductos.length > 0) {
    const estrella = datos.rankingProductos[0];
    resp += `\n🏆 **Producto más vendido:** ${estrella.nombre} (${estrella.unidadesVendidas} unidades, S/ ${estrella.ingresosGenerados.toFixed(2)}).`;
  }
  resp += '\n\n¿Quieres que analicemos tu ganancia estimada o los productos que conviene reponer esta semana?';
  return resp.trim();
};

// 2. Chat Inteligente con SDK oficial @google/genai (Contexto dinámico + Consultas condicionales)
export const consultarAsistenteIA = async (req, res) => {
  const negocioId = req.user.negocioId;
  const { mensaje, historial = [] } = req.body;

  if (!mensaje || !mensaje.trim()) {
    return res.status(400).json({ message: 'Escribe una consulta para el asistente.' });
  }

  // PRE-FILTRO DE 0 TOKENS: rechaza temas ajenos sin consultar BD ni consumir cuota Gemini
  const textoNormPregunta = normalizarFonetico(mensaje);
  const tokensPregunta = textoNormPregunta.split(' ').filter(Boolean);
  if (
    coincideConKeywords(textoNormPregunta, tokensPregunta, PALABRAS_PROHIBIDAS) &&
    !coincideConKeywords(textoNormPregunta, tokensPregunta, PALABRAS_NEGOCIO)
  ) {
    console.log(`[VendaIA PREFILTRO 0 TOKENS] Pregunta rechazada: "${mensaje.slice(0, 60)}"`);
    return res.status(200).json({ respuesta: MENSAJE_FUERA_DE_TEMA, origen: 'PREFILTRO_LOCAL' });
  }

  try {
    // Detectamos intención combinando pregunta actual + último turno del asistente (para entender respuestas cortas como "sí, muéstrame")
    const ultimoMensajeAsistente = [...historial].reverse().find(m => m && m.role !== 'user' && m.text)?.text || '';
    const textoContextoIntencion = tokensPregunta.length <= 4 && ultimoMensajeAsistente
      ? `${textoNormPregunta} ${normalizarFonetico(ultimoMensajeAsistente.slice(-180))}`
      : textoNormPregunta;
    const tokensIntencion = textoContextoIntencion.split(' ').filter(Boolean);

    const pideInventarioOCompras = coincideConKeywords(textoContextoIntencion, tokensIntencion, [
      'comprar', 'compra', 'stock', 'agotado', 'inventario', 'abastecer', 'pedir', 'pedido', 'falta', 'mercaderia', 'proveedor', 'producto', 'precio', 'cuesta', 'categoria', 'reponer', 'telefono', 'numero', 'llamar', 'estancado', 'rotacion', 'parado', 'lento'
    ]);
    const pideVencimientos = coincideConKeywords(textoContextoIntencion, tokensIntencion, [
      'vencer', 'vence', 'vencido', 'vencimiento', 'caducar', 'caduca', 'expira', 'lote', 'lotes', 'malograr'
    ]);
    const pideFiados = coincideConKeywords(textoContextoIntencion, tokensIntencion, [
      'fiado', 'fiao', 'debe', 'deben', 'deuda', 'vecino', 'cliente', 'cobrar'
    ]);
    const pideCaja = coincideConKeywords(textoContextoIntencion, tokensIntencion, [
      'caja', 'saldo', 'capital', 'gasto', 'egreso', 'retiro', 'dinero', 'plata', 'movimiento', 'efectivo', 'yape', 'plin'
    ]);
    const pideRentabilidad = coincideConKeywords(textoContextoIntencion, tokensIntencion, [
      'ganancia', 'ganar', 'rentable', 'margen', 'utilidad'
    ]);
    const pideVendedores = coincideConKeywords(textoContextoIntencion, tokensIntencion, [
      'vendedor', 'cajero', 'ayudante', 'empleado', 'personal', 'quien vendio'
    ]);
    const pideMermas = coincideConKeywords(textoContextoIntencion, tokensIntencion, [
      'merma', 'perdida', 'danado', 'roto', 'baja', 'ajuste'
    ]);

    // Fechas de referencia exactas en hora Perú (UTC-5)
    const ahora = new Date();
    const inicioHoy = obtenerInicioDiaPeruUTC(0);
    const hace7Dias = obtenerInicioDiaPeruUTC(7);
    const hace14Dias = obtenerInicioDiaPeruUTC(14);
    const inicioMes = obtenerInicioMesPeruUTC();

    // --- CONSULTAS EN PARALELO: BASE SIEMPRE EXACTA (SQL) + MÓDULOS CONDICIONALES ---
    const [
      negocio,
      gruposHoy,
      gruposSemana,
      aggSemanaAnterior,
      gruposMes,
      productos,
      ventasRecientes,
      fiados,
      planesCompra,
      movimientosCaja,
      proveedoresDir,
      mermasRecientes
    ] = await Promise.all([
      prisma.negocio.findUnique({
        where: { id: negocioId },
        select: { nombre: true, saldoCaja: true }
      }),
      // Totales exactos por SQL (funcionan aunque la bodega tenga miles de ventas al mes)
      prisma.venta.groupBy({
        by: ['metodoPago'],
        where: { negocioId, createdAt: { gte: inicioHoy } },
        _sum: { total: true },
        _count: { id: true }
      }),
      prisma.venta.groupBy({
        by: ['metodoPago'],
        where: { negocioId, createdAt: { gte: hace7Dias } },
        _sum: { total: true },
        _count: { id: true }
      }),
      prisma.venta.aggregate({
        where: { negocioId, createdAt: { gte: hace14Dias, lt: hace7Dias } },
        _sum: { total: true },
        _count: { id: true }
      }),
      prisma.venta.groupBy({
        by: ['metodoPago'],
        where: { negocioId, createdAt: { gte: inicioMes } },
        _sum: { total: true },
        _count: { id: true }
      }),
      // Catálogo liviano con lotes activos
      prisma.producto.findMany({
        where: { negocioId, estado: true },
        select: {
          id: true,
          nombre: true,
          categoria: true,
          stock: true,
          stockMinimo: true,
          precioCompra: true,
          precioVenta: true,
          proveedor: { select: { nombre: true, telefono: true } },
          lotes: {
            where: { cantidad: { gt: 0 } },
            select: { cantidad: true, fechaVencimiento: true },
            orderBy: [{ fechaVencimiento: 'asc' }, { id: 'asc' }]
          }
        },
        orderBy: { stock: 'asc' }
      }),
      // Últimas 200 ventas para ranking de rotación, ganancia real estimada y ventas por vendedor
      prisma.venta.findMany({
        where: { negocioId },
        select: {
          total: true,
          metodoPago: true,
          createdAt: true,
          vendedor: { select: { nombre: true } },
          detalles: {
            select: {
              productoId: true,
              cantidad: true,
              subtotal: true,
              producto: { select: { nombre: true, precioCompra: true } }
            }
          }
        },
        orderBy: { createdAt: 'desc' },
        take: 200
      }),
      prisma.cuentaPorCobrar.findMany({
        where: { estado: 'PENDIENTE', cliente: { negocioId } },
        select: {
          monto: true,
          fechaLimite: true,
          cliente: { select: { nombre: true, telefono: true } }
        },
        orderBy: { monto: 'desc' }
      }),
      // Consultas condicionales (solo golpean PostgreSQL si la pregunta las necesita)
      pideInventarioOCompras
        ? prisma.planCompra.findMany({
            where: { negocioId },
            select: {
              id: true,
              estado: true,
              totalEsperado: true,
              totalReal: true,
              fechaEsperada: true,
              proveedor: { select: { nombre: true } },
              detalles: {
                select: {
                  cantidadEsperada: true,
                  producto: { select: { nombre: true } }
                }
              }
            },
            orderBy: { fechaCreacion: 'desc' },
            take: 8
          })
        : Promise.resolve([]),
      pideCaja
        ? prisma.movimientoCaja.findMany({
            where: { negocioId },
            select: { tipo: true, categoria: true, monto: true, descripcion: true, createdAt: true },
            orderBy: { createdAt: 'desc' },
            take: 15
          })
        : Promise.resolve([]),
      pideInventarioOCompras
        ? prisma.proveedor.findMany({
            where: { negocioId },
            select: { nombre: true, ruc: true, telefono: true },
            orderBy: { nombre: 'asc' },
            take: 30
          })
        : Promise.resolve([]),
      pideMermas || pideVencimientos
        ? prisma.movimientoInventario.findMany({
            where: { tipo: 'AJUSTE_NEGATIVO', producto: { negocioId } },
            select: {
              cantidad: true,
              motivo: true,
              producto: { select: { nombre: true, precioCompra: true } }
            },
            orderBy: { id: 'desc' },
            take: 12
          }).catch(() => [])
        : Promise.resolve([])
    ]);

    // Métricas exactas de ventas (SQL) + variación semanal
    const metricaHoy = desgloseDesdeGrupos(gruposHoy);
    const metricaSemana = desgloseDesdeGrupos(gruposSemana);
    const metricaMes = desgloseDesdeGrupos(gruposMes);
    const totalSemanaAnterior = Number(aggSemanaAnterior._sum?.total || 0);
    const variacionSemanalPct = totalSemanaAnterior > 0
      ? `${(((metricaSemana.totalRecaudadoNum - totalSemanaAnterior) / totalSemanaAnterior) * 100).toFixed(1)}%`
      : 'Sin base de comparación';

    // Ranking de rotación, productos vendidos recientemente, ganancia estimada y ventas por vendedor
    const conteoProductos = {};
    const idsVendidosReciente = new Set();
    const mapaVendedoresSemana = {};
    let gananciaEstimadaSemana = 0;
    let ventaConCostoSemana = 0;

    ventasRecientes.forEach(v => {
      const esDeEstaSemana = new Date(v.createdAt) >= hace7Dias;
      if (esDeEstaSemana) {
        const nomVendedor = v.vendedor?.nombre || 'Sin asignar';
        if (!mapaVendedoresSemana[nomVendedor]) {
          mapaVendedoresSemana[nomVendedor] = { vendedor: nomVendedor, cantidadVentas: 0, totalVendido: 0 };
        }
        mapaVendedoresSemana[nomVendedor].cantidadVentas += 1;
        mapaVendedoresSemana[nomVendedor].totalVendido += Number(v.total || 0);
      }

      v.detalles.forEach(d => {
        if (d.productoId) idsVendidosReciente.add(d.productoId);
        const nombreProd = d.producto?.nombre || 'Producto';
        if (!conteoProductos[nombreProd]) {
          conteoProductos[nombreProd] = { unidadesVendidas: 0, ingresosGenerados: 0 };
        }
        conteoProductos[nombreProd].unidadesVendidas += d.cantidad;
        conteoProductos[nombreProd].ingresosGenerados += d.subtotal;

        const costoUnit = Number(d.producto?.precioCompra || 0);
        if (esDeEstaSemana && costoUnit > 0) {
          ventaConCostoSemana += Number(d.subtotal || 0);
          gananciaEstimadaSemana += Number(d.subtotal || 0) - (d.cantidad * costoUnit);
        }
      });
    });

    const rankingProductos = Object.entries(conteoProductos)
      .map(([nombre, data]) => ({ nombre, ...data }))
      .sort((a, b) => b.unidadesVendidas - a.unidadesVendidas);

    const ventasPorVendedor = Object.values(mapaVendedoresSemana)
      .sort((a, b) => b.totalVendido - a.totalVendido);

    const productosActivos = productos;
    const productosCriticos = productosActivos.filter(p => p.stock <= (p.stockMinimo || 3));

    // Productos con stock parado sin ventas recientes ("capital dormido")
    const productosSinRotacion = productosActivos
      .filter(p => p.stock > 0 && !idsVendidosReciente.has(p.id))
      .map(p => ({
        nombre: p.nombre,
        stock: p.stock,
        capitalInmovilizado: Number((p.stock * (p.precioCompra || p.precioVenta || 0)).toFixed(2))
      }))
      .sort((a, b) => b.capitalInmovilizado - a.capitalInmovilizado)
      .slice(0, 10);

    // Cálculo de lotes vencidos y próximos a vencer (≤ 15 días en hora de Perú)
    const ahoraPeru = new Date(Date.now() - 5 * 3600000);
    const hoyMediodiaUTC = Date.UTC(
      ahoraPeru.getUTCFullYear(),
      ahoraPeru.getUTCMonth(),
      ahoraPeru.getUTCDate(),
      12, 0, 0
    );
    const formatearFechaUTC = (iso) => {
      const d = new Date(iso);
      return `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`;
    };

    const lotesVencidos = [];
    const lotesPorVencer = [];
    const proximosLotesConFecha = [];

    productosActivos.forEach(p => {
      (p.lotes || []).forEach(l => {
        if (!l.fechaVencimiento || l.cantidad <= 0) return;
        const fv = new Date(l.fechaVencimiento);
        const fvMediodiaUTC = Date.UTC(fv.getUTCFullYear(), fv.getUTCMonth(), fv.getUTCDate(), 12, 0, 0);
        const dias = Math.round((fvMediodiaUTC - hoyMediodiaUTC) / 86400000);
        const info = {
          nombre: p.nombre,
          cantidad: l.cantidad,
          fecha: formatearFechaUTC(l.fechaVencimiento),
          diasRestantes: dias,
          detalleDias: dias < 0 ? `venció hace ${Math.abs(dias)} día(s)` : dias === 0 ? 'vence hoy' : `en ${dias} día(s)`
        };
        proximosLotesConFecha.push(info);
        if (dias <= 0) lotesVencidos.push(info);
        else if (dias <= 15) lotesPorVencer.push(info);
      });
    });

    lotesVencidos.sort((a, b) => a.diasRestantes - b.diasRestantes);
    lotesPorVencer.sort((a, b) => a.diasRestantes - b.diasRestantes);
    proximosLotesConFecha.sort((a, b) => a.diasRestantes - b.diasRestantes);

    const topRentables = productosActivos
      .filter(p => p.precioCompra && p.precioCompra > 0)
      .map(p => ({
        nombre: p.nombre,
        precioCompra: p.precioCompra,
        precioVenta: p.precioVenta,
        gananciaUnitaria: p.precioVenta - p.precioCompra,
        porcentajeMargen: ((p.precioVenta - p.precioCompra) / p.precioCompra) * 100
      }))
      .sort((a, b) => b.gananciaUnitaria - a.gananciaUnitaria);

    const datosParaRespaldo = {
      nombreBodega: negocio?.nombre || 'Mi Bodega',
      saldoCaja: negocio?.saldoCaja || 0,
      ventasHoyCount: metricaHoy.cantidadVentas,
      totalHoy: metricaHoy.totalRecaudadoNum,
      ventasSemanaCount: metricaSemana.cantidadVentas,
      totalSemana: metricaSemana.totalRecaudadoNum,
      ventasMesCount: metricaMes.cantidadVentas,
      totalMes: metricaMes.totalRecaudadoNum,
      gananciaEstimadaSemana,
      rankingProductos,
      ventasPorVendedor,
      topRentables,
      productosActivos,
      productosCriticos,
      lotesVencidos,
      lotesPorVencer,
      fiados
    };

    // Detección de productos mencionados explícitamente en la consulta
    const tokensLargos = tokensPregunta.filter(t => t.length >= 4);
    const productosMencionados = tokensLargos.length > 0
      ? productosActivos.filter(p => {
          const nombreNorm = normalizarFonetico(p.nombre);
          const catNorm = normalizarFonetico(p.categoria || '');
          return tokensLargos.some(t => nombreNorm.includes(t) || catNorm.includes(t));
        }).slice(0, 25)
      : [];

    // --- ARMADO DE CONTEXTO JSON COMPACTO SEGÚN INTENCIÓN ---
    const contextoNegocio = {
      fechaActualPeru: ahora.toLocaleDateString('es-PE', {
        timeZone: 'America/Lima',
        weekday: 'long',
        year: 'numeric',
        month: 'long',
        day: 'numeric'
      }),
      nombreBodega: negocio?.nombre || 'Mi Bodega',
      capitalDisponibleEnCaja: `S/ ${(negocio?.saldoCaja || 0).toFixed(2)}`,
      metricasVentasExactas: {
        hoy: {
          cantidadVentas: metricaHoy.cantidadVentas,
          totalRecaudado: metricaHoy.totalRecaudado,
          porMedioPago: metricaHoy.porMedioPago
        },
        ultimos7Dias: {
          cantidadVentas: metricaSemana.cantidadVentas,
          totalRecaudado: metricaSemana.totalRecaudado,
          porMedioPago: metricaSemana.porMedioPago,
          comparativaVsSemanaAnterior: `${variacionSemanalPct} (semana previa: S/ ${totalSemanaAnterior.toFixed(2)})`,
          gananciaNetaEstimada: ventaConCostoSemana > 0
            ? `S/ ${gananciaEstimadaSemana.toFixed(2)} (calculado sobre S/ ${ventaConCostoSemana.toFixed(2)} con costo registrado)`
            : 'Sin costos registrados en ventas de esta semana'
        },
        esteMes: {
          cantidadVentas: metricaMes.cantidadVentas,
          totalRecaudado: metricaMes.totalRecaudado,
          porMedioPago: metricaMes.porMedioPago
        }
      },
      resumenRapido: {
        totalProductosActivos: productosActivos.length,
        productosStockCritico: productosCriticos.length,
        lotesVencidos: lotesVencidos.length,
        lotesPorVencer15Dias: lotesPorVencer.length,
        vecinosConFiado: fiados.length,
        totalFiadosPorCobrar: `S/ ${fiados.reduce((acc, f) => acc + f.monto, 0).toFixed(2)}`
      },
      topProductosMasVendidos: rankingProductos.slice(0, 8)
    };

    if (pideVendedores || (!pideFiados && !pideVencimientos && !pideInventarioOCompras)) {
      contextoNegocio.ventasPorVendedorUltimos7Dias = ventasPorVendedor.slice(0, 8).map(v => ({
        vendedor: v.vendedor,
        cantidadVentas: v.cantidadVentas,
        totalVendido: `S/ ${v.totalVendido.toFixed(2)}`
      }));
    }

    if (pideRentabilidad || (!pideFiados && !pideVencimientos && !pideInventarioOCompras)) {
      contextoNegocio.topProductosMasRentables = topRentables.slice(0, 8).map(p => ({
        nombre: p.nombre,
        gananciaUnitaria: `S/ ${p.gananciaUnitaria.toFixed(2)}`,
        margen: `${p.porcentajeMargen.toFixed(0)}%`
      }));
    }

    if (pideInventarioOCompras || productosMencionados.length > 0) {
      contextoNegocio.productosUrgentesReabastecer = productosCriticos.slice(0, 20).map(p => ({
        nombre: p.nombre,
        stock: p.stock,
        minimo: p.stockMinimo || 3,
        costoCompra: p.precioCompra ? `S/ ${p.precioCompra.toFixed(2)}` : 'N/A',
        proveedor: p.proveedor?.nombre || 'Sin proveedor',
        telefonoProveedor: p.proveedor?.telefono || 'No registrado'
      }));

      if (productosSinRotacion.length > 0) {
        contextoNegocio.productosSinVentasRecientes = productosSinRotacion;
      }

      if (planesCompra.length > 0) {
        contextoNegocio.planesDeCompraRecientes = planesCompra.slice(0, 6).map(pc => ({
          pedidoId: pc.id,
          proveedor: pc.proveedor?.nombre,
          estado: pc.estado,
          total: `S/ ${(pc.estado === 'RECIBIDO' ? pc.totalReal : pc.totalEsperado).toFixed(2)}`,
          // En pedidos PENDIENTES incluimos qué viene en camino para no recomendar duplicar compras
          ...(pc.estado === 'PENDIENTE'
            ? {
                productosEnCamino: (pc.detalles || [])
                  .slice(0, 8)
                  .map(d => `${d.cantidadEsperada}x ${d.producto?.nombre || 'Producto'}`)
              }
            : {})
        }));
      }

      if (proveedoresDir.length > 0) {
        contextoNegocio.directorioProveedores = proveedoresDir.map(
          pr => `${pr.nombre} (Tel: ${pr.telefono || '-'}, RUC: ${pr.ruc || '-'})`
        );
      }

      const listaCatalogo = productosMencionados.length > 0 ? productosMencionados : productosActivos.slice(0, 70);
      contextoNegocio.productosConsultados = listaCatalogo.map(
        p => `${p.nombre} [${p.categoria || '-'}] stk:${p.stock} min:${p.stockMinimo || 3} comp:${p.precioCompra ?? '-'} vta:${p.precioVenta} prov:${p.proveedor?.nombre || '-'}`
      );
    }

    if (pideVencimientos || productosMencionados.length > 0) {
      contextoNegocio.controlDeVencimientos = {
        umbralAlertaDias: 15,
        lotesVencidos: lotesVencidos.slice(0, 20),
        lotesPorVencerEn15Dias: lotesPorVencer.slice(0, 20),
        proximosLotesConFecha: proximosLotesConFecha.slice(0, 20)
      };
    }

    if (pideMermas && mermasRecientes.length > 0) {
      contextoNegocio.ultimasMermasYBajas = mermasRecientes.map(m => ({
        producto: m.producto?.nombre || 'Producto',
        cantidadRetirada: m.cantidad,
        perdidaEstimada: m.producto?.precioCompra
          ? `S/ ${(m.cantidad * m.producto.precioCompra).toFixed(2)}`
          : 'N/A',
        motivo: m.motivo || 'Ajuste negativo'
      }));
    }

    if (pideFiados) {
      contextoNegocio.fiadosPendientesDeCobro = fiados.slice(0, 25).map(f => ({
        vecino: f.cliente.nombre,
        telefono: f.cliente.telefono || 'Sin teléfono',
        deuda: `S/ ${f.monto.toFixed(2)}`,
        fechaLimite: f.fechaLimite ? new Date(f.fechaLimite).toLocaleDateString('es-PE') : 'Sin fecha'
      }));
    }

    if (pideCaja) {
      contextoNegocio.ultimosMovimientosDeCaja = movimientosCaja.slice(0, 12).map(m => ({
        tipo: m.tipo,
        categoria: m.categoria,
        monto: `S/ ${m.monto.toFixed(2)}`,
        descripcion: m.descripcion
      }));
    }

    const instruccionSistema = `Eres VendaIA, el asesor comercial, logístico y financiero exclusivo de la bodega "${negocio?.nombre || 'la tienda'}".
REGLAS ESTRICTAS:
1. LÍMITE DE TEMA: SOLO respondes preguntas relacionadas con el negocio (ventas, ganancias, vendedores/cajeros, inventario, lotes y vencimientos, mermas, compras, proveedores, fiados o flujo de caja de esta bodega).
2. TOLERANCIA ORTOGRÁFICA Y MODISMOS: El dueño escribe rápido desde celular o tablet con faltas de ortografía o modismos peruanos (ej: "com e esta yendo e eta seman?", "cuanto bendi oy", "kien me deve plata", "k prod ba benser"). Interpreta siempre su intención sin corregirle la ortografía.
3. RECHAZO DE TEMAS AJENOS: Si pregunta por cualquier tema ajeno a la bodega (fútbol, política, chistes, clima, tareas, programación, etc.), responde ÚNICAMENTE con esta frase exacta:
"${MENSAJE_FUERA_DE_TEMA}"
4. CERO INVENCIÓN: Usa EXCLUSIVAMENTE los datos reales del JSON. Nunca inventes cifras, productos ni teléfonos. Si un dato no está en el JSON, dilo brevemente.
5. ESTILO CONSULTIVO Y PROACTIVO (OBLIGATORIO en preguntas de negocio):
   - Responde primero de forma directa, clara y ordenada usando Soles (S/) y viñetas cortas.
   - Agrega 1 recomendación práctica y accionable basada en los datos reales (por ejemplo: avisar si un producto crítico ya viene en un pedido pendiente, sugerir liquidar un lote por vencer, priorizar cobrar un fiado alto, o destacar un cambio vs. la semana anterior).
   - Cierra siempre con UNA sola pregunta corta de seguimiento que invite al dueño a profundizar en el siguiente paso lógico (sin repetir lo ya dicho).

DATOS EN TIEMPO REAL DE LA BODEGA:
${JSON.stringify(contextoNegocio)}`;

    const apiKey = process.env.GEMINI_API_KEY?.trim();
    let respuestaTexto = '';
    let origenRespuesta = 'RESPALDO_LOCAL';

    if (apiKey) {
      const ai = new GoogleGenAI({ apiKey });

      const historialReciente = historial
        .filter(m => m && typeof m.text === 'string' && m.text.trim() && !m.text.includes('Ocurrió un problema de conexión'))
        .slice(-4)
        .map(m => `${m.role === 'user' ? 'Dueño' : 'VendaIA'}: ${m.text.slice(0, 450)}`)
        .join('\n');

      const inputUsuario = historialReciente
        ? `Conversación reciente:\n${historialReciente}\n\nMensaje actual del dueño: ${mensaje.trim()}`
        : mensaje.trim();

      // Prioridad oficial optimizada para velocidad y cuota gratuita diaria
      const modelosConfig = [
        { model: 'gemini-3.5-flash-lite', thinking_level: 'minimal' },
        { model: 'gemini-3.8-flash', thinking_level: 'low' },
        { model: 'gemini-4-hydrogen', thinking_level: 'low' }
      ];

      for (const { model, thinking_level } of modelosConfig) {
        if (respuestaTexto) break;
        try {
          const interaction = await conTimeout(
            ai.interactions.create({
              model,
              system_instruction: instruccionSistema,
              input: inputUsuario,
              generation_config: {
                thinking_level,
                max_output_tokens: 2048
              }
            }),
            25000
          );

          const textoExtraido = extraerTextoInteraccion(interaction);
          if (textoExtraido) {
            respuestaTexto = textoExtraido;
            origenRespuesta = model;
            const u = interaction?.usage;
            console.log(
              `[VendaIA OK] Modelo: ${model} (${thinking_level}) | Tokens in/out/thought: ${u?.total_input_tokens ?? '?'}/${u?.total_output_tokens ?? '?'}/${u?.total_thought_tokens ?? 0} | Pregunta: "${mensaje.slice(0, 60)}"`
            );
          } else {
            console.warn(`[VendaIA AVISO] ${model} devolvió respuesta vacía (status: ${interaction?.status ?? 'desconocido'}).`);
          }
        } catch (err) {
          const status = err?.status || err?.response?.status;
          const detalle = err?.message || String(err);
          console.warn(`[VendaIA ERROR] ${model} (status ${status ?? 'timeout'}):`, detalle);

          if (status === 401 || status === 403) break;
        }
      }
    }

    if (!respuestaTexto) {
      respuestaTexto = generarAnalisisLocalInteligente(mensaje, datosParaRespaldo);
      console.log(`[VendaIA RESPALDO LOCAL] Pregunta: "${mensaje.slice(0, 60)}"`);
    }

    res.status(200).json({ respuesta: respuestaTexto, origen: origenRespuesta });
  } catch (error) {
    console.error('Error en consultarAsistenteIA:', error);
    res.status(500).json({ message: 'Error al procesar la consulta con el asistente IA.' });
  }
};