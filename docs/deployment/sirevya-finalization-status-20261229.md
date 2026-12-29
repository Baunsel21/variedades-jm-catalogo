# Cierre técnico y bloqueos externos de Sirevya — 29-dic-2026

**Nota de vigencia:** las secciones iniciales describen la auditoría antes de instalar la migración POS/CAS. La actualización posterior al final de este documento es la fuente de verdad para ese componente.

Este documento consolida evidencia de solo lectura y separa el trabajo que ya está implementado de las acciones que dependen de cuentas, dispositivos o datos del propietario. No autoriza despliegues, cambios de datos ni configuración sensible de Producción.

## Cambios de interfaz en curso

- PR #422: acabado visual de categorías, tarjetas y accesos flotantes; CI observado en verde.
- PR #423 (apilado sobre #422): deja explícita la selección independiente de imagen para computador (`image_url`) y celular (`mobile_image_url`), agrega previsualización por dispositivo, limita la altura del hero solo desde 761 px y programa la primera aparición del widget flotante en cuanto el catálogo está listo. El resto de las apariciones conserva los valores almacenados (30 s de intervalo y 3 s visible).
- La campaña de producción no se cambió, no se habilitaron botones nuevos y se mantienen las reglas que la ocultan ante checkout, ficha, carrito o pie de página.
- El render del widget crea una X de cierre y las acciones activas configuradas. El registro de campaña leído contiene los iconos 👑, 🔥 y ⭐; no contiene un corazón. No hay un corazón dentro del markup del widget. El origen del corazón observado visualmente no se puede atribuir al widget sin una inspección del DOM real del navegador. No retirar los corazones legítimos de favoritos del catálogo.

## Seguridad Supabase — consultas de solo lectura

| Comprobación | Producción | Sandbox |
|---|---:|---:|
| Tablas examinadas (public/private) | 55 | 52 |
| Tablas con RLS desactivado | 0 | 0 |
| Tablas sin políticas RLS | 39 | 37 |
| Tablas sin política pero con grants directos a anon/authenticated | 0 | 0 |
| Funciones SECURITY DEFINER | 220 | 200 |
| SECURITY DEFINER sin search_path fijo | 0 | 0 |
| SECURITY DEFINER invocables por roles cliente | 85 | 72 |
| Funciones con prefijo admin_ sin guardia de identidad visible en definición | 0 | 0 |

Los avisos del linter sobre ejecución pública incluyen RPC necesarias del catálogo, cotización y creación de contraentrega. Las funciones administrativas revisadas contienen comprobaciones internas de identidad/administrador. No se retiraron permisos a funciones públicas ni se añadieron políticas genéricas.

### Protección de contraseñas filtradas

El asesor de Supabase indica que **Leaked Password Protection está desactivada tanto en Producción como en Sandbox**. La organización `Variedades JM` está en el plan **Free**; la documentación oficial de Supabase indica que la función solo está disponible en Pro y superiores ([Password security](https://supabase.com/docs/guides/auth/password-security)). Por tanto, no es activable mientras se mantenga el plan actual. Tras una eventual actualización de plan, se habilita en el panel del proyecto en Authentication → Providers → Email / Auth settings y se prueba login, registro y reset; no se modificó la configuración remota.

### Índices y claves foráneas

| Métrica | Producción | Sandbox |
|---|---:|---:|
| Claves foráneas | 48 | 43 |
| Claves foráneas sin índice de cobertura inicial | 20 | 21 |
| Índices no únicos con cero lecturas en las estadísticas actuales | 89 | 99 |

Las estadísticas se reiniciaron en fechas distintas (Producción: 25-ago-2026; Sandbox: 10-nov-2026). Cero lecturas no demuestra que un índice sea innecesario. No se eliminaron índices ni se crearon otros sin revisión de planes de consulta, carga y escrituras.

## Migraciones — estado leído

- Producción: 121 registros remotos y 117 archivos SQL con versionado convencional en `supabase/migrations`. Hay fuentes históricas verificadas por hash en la documentación, pero no se declara igualdad total fuente por fuente.
- Sandbox: 133 registros remotos. El manifiesto activo registra 125 versiones; 8 versiones están excluidas deliberadamente (Wompi/bootstrap protegidos). La carpeta aislada tiene 130 archivos: 125 aplicadas más 5 pendientes.
- No se ejecutó `db push`, migración, DDL ni reparación de `schema_migrations`.

## Pagos, Wompi y PSE

- `online_payments_enabled=false` en Producción.
- La regresión de nueva compra Wompi en CI del bloque actual pasó; esto no es una compra PSE real.
- No se inició una transacción PSE Sandbox ni se alteraron webhooks, reservas, pedidos, inventario o secretos. Una prueba PSE de extremo a extremo necesita sesión/cuenta Wompi Sandbox y autorización operativa del propietario; no debe marcarse como realizada por un test sintético.

## WhatsApp / Meta

- El webhook y dispatcher están desplegados según el estado documentado; worker y dispatcher reciben llamadas de cron cada minuto en Producción.
- No hay WABA conectada ni mensajes reales en inbox/outbox/handoff; las tablas observadas están vacías.
- El sender permanece desactivado. No se debe activar hasta terminar Embedded Signup/Coexistence, validar una conversación de prueba y recibir aprobación expresa del propietario.
- Pasos de Meta y página de conexión: `docs/deployment/whatsapp-meta-coexistence-20261229.md` y `https://sirevya.com.co/admin-whatsapp-conexion.html`.

## Datos y pruebas que requieren al propietario

1. **Datos legales:** falta el nombre legal/razón social, tipo de persona, identificación (cédula/NIT), domicilio para notificaciones y confirmación del correo/canal responsable. No se deben inventar ni publicar valores de ejemplo. Referencia: `docs/legal/datos-del-responsable-pendientes.md`.
2. **Android físico:** las pruebas automatizadas de navegador no sustituyen una prueba con dispositivo Android real, sesión administrativa autorizada y carga de imágenes contra Sandbox.
3. **Cloudflare Images/R2:** la integración del Worker al catálogo sigue incompleta. Requiere bucket R2, token/credenciales apropiadas y autorización para integrar/redimensionar URLs. No se cambió DNS, Worker de Producción ni configuración Cloudflare.
4. **Meta:** requiere la acción del propietario en el Business Manager, Embedded Signup en el teléfono y los permisos que Meta conceda a la app.
5. **PSE Sandbox:** requiere cuenta y sesión de prueba del proveedor y autorización para crear una transacción de prueba.

## Alcance de esta entrega

Solo se prepararon cambios locales al repositorio en PRs Draft y se ejecutaron consultas de lectura. No se fusionó ni publicó ningún PR, no se desplegaron cambios de frontend en Producción y no se cambiaron datos, secretos, Auth, RLS, índices, funciones de pago, cron, DNS o Cloudflare.


## Actualización tras la auditoría y reparación POS — 29-dic-2026

### POS y edición de productos en Producción

Se aplicó la migración lógica 20261227010100_admin_product_compare_and_swap_pos_idempotency. Supabase la registró como versión 20261229221608, tamaño UTF-8 10.296 bytes, MD5 836c6b8376529af536ebab1bc1dd629d. La fuente queda archivada bajo supabase/migrations/20261229221608_20261227010100_admin_product_compare_and_swap_pos_idempotency.sql.

Verificaciones posteriores:
- admin_update_product_if_unchanged_secure, admin_register_inventory_sale_idempotent y sirevya_private.admin_pos_sale_requests existen.
- Ambas funciones tienen search_path=pg_catalog, public, pg_temp.
- anon no tiene EXECUTE; authenticated sí.
- Las dos funciones devolvieron FORBIDDEN cuando se invocaron sin identidad administrativa.
- El libro POS tenía 0 filas al terminar. No se creó venta de prueba ni se editó inventario de Producción.
- Sandbox ya contenía la misma migración lógica con versión 20261227214214 y MD5 idéntico.

La batería PostgreSQL 17 existente cubre los dos contratos canónicos (Producción de 5 argumentos y Sandbox de 6 argumentos), carreras por la última unidad, reintento concurrente con el mismo request_id, edición CAS, conflicto de snapshot y permisos. Se volverá a ejecutar en CI por los cambios de reconciliación del PR.

### Revisión de inventario y catálogo

Consulta de solo lectura sobre Producción:
- 90 productos y 148 unidades registradas; 87 productos tienen variantes.
- 0 productos con cantidades negativas.
- 0 diferencias entre products.quantity y la suma de stock de sus variantes.
- 0 códigos vacíos, precios de venta/costo inválidos o fotos principales faltantes.
- La tabla sales contiene 40 registros.

La función POS canónica actualiza products.quantity/stock de variantes y escribe cada venta en sales. No inserta filas en inventory_movements; esa tabla tiene un trigger separado para eventos de ajustes manuales de inventario. Por tanto, sus 0 filas no demuestran que las ventas no hayan descontado stock. No se reconstruyeron movimientos históricos ni se alteraron cantidades.

### Telegram y registros

Las 2 filas dead de la outbox corresponden a reservation.created del 15-nov-2026 con error reservation_unlinked. Las dos reservas fuente existen, pero ya están en estado EXPIRED. No se reintentaron para evitar enviar avisos de reservas antiguas.

La consulta estricta de logs PostgreSQL por prefijos ERROR:/FATAL: y códigos equivalentes no devolvió eventos recientes. El conteo previo de mensajes que contenían la palabra error incluía SQL almacenado como texto y no era una métrica válida de errores.

### Pendientes que no se pueden cerrar sin gasto, credenciales o intervención del propietario

- Copias de seguridad automáticas/retención ampliada y protección de contraseñas filtradas: requieren actualizar el plan Supabase o un servicio externo. No se compró ni activó nada.
- Worker de optimización y entrega de imágenes: necesita nombre/permisos del bucket R2 y puede implicar cobros por transformación. No se reemplazó el Worker que acepta cargas de imágenes.
- Protección de rama main: el estado consultado es protected=false; la conexión GitHub disponible no tiene permiso administrativo para cambiar la protección. Requiere acción de un propietario con acceso de administración.
- Prueba PSE Sandbox y una venta presencial real: requieren sesión operativa del propietario. No se iniciaron transacciones ni ventas de prueba en Producción.
- Datos legales del responsable: necesitan información exacta del titular; no se inventaron.
- Prueba física de selector de archivos/cámara en Android: las pruebas de navegador no sustituyen el control en un dispositivo real.
- La integración de pagos encontrada es Wompi y contraentrega; no se encontró código de WooCommerce en el repositorio. Los pagos online en Producción continúan desactivados.

No se modificaron Wompi, webhooks, checkout, reservas, tarifas, cupones, secretos, DNS, Cloudflare, productos ni ventas durante esta actualización. WhatsApp sigue fuera del alcance acordado.
