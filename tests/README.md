# Pruebas

Prueban `apps-script/Code.gs` y `apps-script/Catalogos.gs` con Node, simulando las APIs de Google
(SpreadsheetApp, DriveApp, MailApp, etc.). No se copian a Apps Script.

```
node tests/servidor.test.js
```

Recorren el flujo completo (crear con varios códigos, validaciones contra Reglas, diseños de la planilla Diseños,
especificación especial, código existente en BaseDatos, adjuntos, tareas,
PMO → T&D (factibilidad por código, Aprobado PMO, devolución) → Costos → Operaciones Portuarias
(propone otro PAK) → Producción → PMO validación → Codificación (briefing) → Operaciones,
cancelación y reapertura, compatibilidad con datos antiguos) y terminan con
`RESULTADO: N correctas, 0 con error`.
