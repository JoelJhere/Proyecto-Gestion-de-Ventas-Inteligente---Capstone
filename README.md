# VendaIA — Sistema Web POS y Gestión Comercial Inteligente para Bodegas

**VendaIA** es una aplicación web *full-stack* con arquitectura **SaaS Multi-Tenant** diseñada para digitalizar y optimizar la operación diaria de bodegas y minimarkets. Integra punto de venta, facturación electrónica (SUNAT/Nubefact), control de inventario por lotes y fechas de vencimiento (**FEFO**), gestión de fiados, compras a proveedores, flujo de caja en tiempo real y un asistente comercial basado en Inteligencia Artificial (**Google Gemini API**).

---

## Arquitectura y Características Clave

* **Arquitectura Multi-Tenant:** Aislamiento lógico de datos por negocio (`negocioId`) sobre PostgreSQL, permitiendo que múltiples bodegas operen de forma independiente sobre la misma infraestructura.
* **Control de Inventario FEFO (*First-Expired, First-Out*):** Gestión automática de lotes que descuenta primero las unidades más próximas a vencer en cada venta.
* **Diseño Responsivo Adaptativo:** Interfaz optimizada para celular, tablet y escritorio (tarjetas en pantallas pequeñas y tablas completas en escritorio) con paginación estandarizada (`20 / 30 / 40 / 50` registros por página).
* **Transacciones Atómicas:** Operaciones críticas (ventas, recepción de mercadería y cobro de fiados) ejecutadas mediante transacciones en Prisma para garantizar consistencia entre stock, lotes y saldo de caja.

---

## Módulos del Sistema

### 1. Autenticación y Registro Multi-Bodega (`Login`)
Gestiona el acceso seguro mediante **JWT (JSON Web Tokens)** y el registro de nuevas bodegas. Incluye validación de contraseñas seguras, aceptación de Términos y Condiciones, y control de acceso basado en roles (`SUPER_ADMIN`, `ADMIN` y `AYUDANTE`).

### 2. Punto de Venta (`POS`)
Módulo principal de atención al cliente. Permite armar el carrito de compras mediante búsqueda rápida o **escaneo de códigos de barras por cámara**, calcula automáticamente el IGV y procesa ventas con distintos medios de pago (**Efectivo, Yape/Plin, Transferencia y Fiado**). Emite tickets simples, boletas y facturas electrónicas integradas con **Nubefact/SUNAT**, soporta envío de comprobantes por correo electrónico (**Brevo**) y descuenta stock automáticamente aplicando lógica **FEFO**.

### 3. Control de Fiados
Administra las cuentas por cobrar otorgadas a clientes frecuentes. Cuenta con un **Directorio de Vecinos** que autocompleta datos en el Punto de Venta, alertas visuales de plazos vencidos, reprogramación de fechas límite, registro de cobros con calculadora de vuelto (vinculado automáticamente a caja) y envío de recordatorios detallados por **WhatsApp**.

### 4. Gestión de Productos (Inventario y Lotes FEFO)
Control integral del catálogo de la bodega. Incluye:
* CRUD de productos con detección inteligente anti-duplicados y **catálogo global compartido** para productos con código de barras comercial (excluyendo códigos internos `AJ-`).
* **Control de fechas de vencimiento por lotes (FEFO)** con alertas a 15 días, filtros rápidos (*Solo Stock Bajo* y *Por Vencer*), edición de fechas y baja por merma.
* **Cálculo automático bidireccional de márgenes de ganancia** configurable por bodega.
* Escáner de cámara y generación/impresión de etiquetas de código de barras.

### 5. Proveedores
Administra los distribuidores que abastecen el negocio con validación de **RUC/DNI único por bodega**, autocompletado de razón social o nombre mediante consulta externa a padrón SUNAT/RENIEC, vinculación directa con el inventario y accesos rápidos de llamada y WhatsApp.

### 6. Plan de Compras
Organiza las órdenes de reposición y su ingreso físico al almacén. Permite registrar productos comprados y **bonificaciones/ofertas gratuitas (`S/ 0.00`)** sin alterar el costo real del producto. Durante la recepción de mercadería controla entregas parciales o productos sin stock, permite asignar la **fecha de vencimiento del lote entrante** y actualiza automáticamente existencias y egresos de caja. Separa la vista bajo demanda en **Pendientes por Recibir** e **Historial de Recibidos**.

### 7. Historial y Finanzas
Dividido en dos vistas de auditoría:
* **Comprobantes:** Historial paginado en servidor con filtros por periodo (*Hoy, Semana, Mes, Año y Personalizado*), buscador por cliente o correlativo, vista previa/impresión de tickets y exportación de reportes a **Excel (`.xlsx`)**.
* **Flujo de Caja:** Control del capital disponible desglosado en efectivo y medios digitales, registro manual de ingresos de capital o gastos/retiros, libro diario filtrable y **gráfico interactivo de evolución de capital**.

### 8. Configuración (SUNAT y Negocio)
Centraliza los datos comerciales y fiscales de la bodega (nombre comercial, razón social, RUC, dirección, logotipo, porcentaje de IGV y mensaje de ticket), así como las credenciales de facturación electrónica (**Ruta y Token de Nubefact**).

### 9. Gestión de Usuarios
Permite al administrador crear, editar, suspender o reactivar cuentas de colaboradores (`ADMIN` y `AYUDANTE`) dentro de su bodega, protegiendo la cuenta activa en sesión para evitar bloqueos accidentales.

### 10. Asistente Comercial Inteligente (`VendaIA`)
Asistente conversacional flotante (arrastrable y redimensionable) conectado en tiempo real a los datos de la bodega mediante **Google Gemini API**. Responde consultas sobre ventas, productos más rentables, stock crítico, fiados, flujo de caja y lotes próximos a vencer. Cuenta con un candado estricto al dominio comercial y un **motor de respaldo local tolerante a faltas de ortografía y modismos peruanos**.

---

## Stack Tecnológico

| Capa | Tecnologías |
| :--- | :--- |
| **Frontend** | React, Vite, Tailwind CSS, Framer Motion, Axios, React Hot Toast, `html5-qrcode`, `react-barcode`, SheetJS (`xlsx`) |
| **Backend** | Node.js, Express, Prisma ORM, JWT, Bcrypt, Axios |
| **Base de Datos** | PostgreSQL (alojada en Supabase) |
| **Integraciones** | Google Gemini API, Nubefact (SUNAT), Brevo (Email transaccional), Consulta DNI/RUC, WhatsApp Web |
| **Despliegue** | Vercel (Frontend) • Render (Backend) • Supabase (PostgreSQL) |

---

## Estructura del Proyecto

```text
├── backend/
│   ├── controllers/     # Lógica de negocio por módulo (ventas, productos, compras, IA, etc.)
│   ├── middleware/      # Autenticación JWT y verificación de roles
│   ├── prisma/          # Esquema relacional (schema.prisma)
│   ├── routes/          # Definición de endpoints REST
│   ├── utils/           # Utilidades compartidas (lógica de lotes y salida FEFO)
│   └── index.js         # Punto de entrada del servidor Express
└── frontend-vite/
    ├── src/
    │   ├── components/  # Componentes reutilizables (AsistenteIA, ComprobanteDetallado, Layout, etc.)
    │   ├── context/     # Contexto global de configuración del negocio
    │   └── pages/       # Vistas de cada módulo operativo
    └── package.json
```

---

## Instalación y Ejecución Local

### Requisitos previos
* Node.js (v18 o superior)
* Base de datos PostgreSQL (local o Supabase)

### 1. Configurar el Backend
```bash
cd backend
npm install
```

Crea un archivo `.env` dentro de `backend/` con las siguientes variables:
```env
DATABASE_URL="postgresql://..."
DIRECT_URL="postgresql://..."
JWT_SECRET="tu_clave_secreta"
GEMINI_API_KEY="tu_api_key_de_gemini"
BREVO_API_KEY="tu_api_key_de_brevo"
EMAIL_USER="correo_remitente@ejemplo.com"
FRONTEND_URL="http://localhost:5173"
PORT=3000
```

Sincroniza el esquema con PostgreSQL y levanta el servidor:
```bash
npx prisma db push
npx prisma generate
npm run dev
```

### 2. Configurar el Frontend
```bash
cd frontend-vite
npm install
npm run dev
```

---

## Enlaces y Equipo

* **Aplicación en producción:** `[Enlace de Vercel]`
* **Desarrollado por:** `[Nombres de los integrantes]`
