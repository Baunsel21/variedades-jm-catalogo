# Cierre técnico y bloqueos externos de Sirevya — 29-dic-2026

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
