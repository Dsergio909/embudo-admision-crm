"""Revisión del repo con un modelo local de Ollama, un ángulo por vez.

Es una segunda opinión: cada hallazgo se comprueba a mano contra el código o los datos
antes de aceptarlo. Solo usa la biblioteca estándar de Python 3.12.

Uso:
    py -3.12 revision/revisar_ia_local.py                    # los cinco ángulos
    py -3.12 revision/revisar_ia_local.py --angulo cifras    # uno solo
    py -3.12 revision/revisar_ia_local.py --modelo qwen38-64k:latest

Antes de empezar revisa que la GPU esté libre (ollama ps y nvidia-smi). Si no lo está, sale sin hacer nada.
La salida queda en revision/ia_local/<ángulo>.md (esa carpeta no se sube a GitHub).
"""
from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
SALIDA = RAIZ / "revision" / "ia_local"
OLLAMA = "http://localhost:11434"
MODELO_POR_DEFECTO = "qwen38-64k:latest"
VRAM_LIBRE_MINIMA_MB = 12000
LIMITE_CARACTERES = 150_000  # cabe en un contexto de 64k tokens con margen

FORMATO = """Responde SOLO con una lista de hallazgos en este formato exacto, uno por bloque:

### Hallazgo N
- Archivo: ruta/del/archivo
- Línea: número (o «no aplica»)
- Qué pasa: una o dos frases
- Cómo comprobarlo: el comando, la prueba o la línea exacta que hay que mirar

Si no encuentras nada en este ángulo, responde solo: «Sin hallazgos».
No inventes líneas ni archivos: cita solo lo que está en el texto que te paso.
Escribe en español."""

ANGULOS = {
    "logica": {
        "titulo": "Lógica y casos borde",
        "archivos": ["src/reglas.js", "src/seguimiento.js", "scripts/cuadre.mjs", "config/etapas.json", "config/cohortes.json"],
        "pregunta": (
            "Revisa la lógica de validación, calificación, seguimiento e indicadores. Busca casos borde que "
            "den un resultado equivocado: campos vacíos o con espacios, tildes, celulares raros, fechas en el "
            "cambio de día de Bogotá (UTC-5), divisiones por cero, medianas con 0 o 1 dato, negocios que "
            "saltan etapas, recordatorios repetidos el mismo día o más de 2."
        ),
    },
    "seguridad": {
        "titulo": "Seguridad y privacidad",
        "archivos": ["src/reglas.js", "src/plantillas.js", "formulario/formulario.js", "formulario/index.html",
                     "scripts/construir_flujos.mjs", "scripts/lib/n8n.mjs", "scripts/lib/api.mjs", ".env.ejemplo", ".gitignore"],
        "pregunta": (
            "Busca problemas de seguridad y privacidad: claves o tokens escritos en el código, datos personales "
            "guardados sin autorización, HTML sin escapar en correos o en el informe, entradas que no se validan, "
            "CORS demasiado abierto, archivos con secretos que no estén en .gitignore."
        ),
    },
    "cifras": {
        "titulo": "Cifras del README contra resultados/",
        "archivos": ["README.md", "resultados/e2e_ultimo.json"],
        "pregunta": (
            "Compara CADA cifra que aparece en README.md con resultados/e2e_ultimo.json. Reporta toda cifra del "
            "README que no esté en el JSON, que esté redondeada distinto o que no coincida. Cita la cifra y la "
            "clave del JSON de donde debería salir."
        ),
    },
    "redaccion": {
        "titulo": "Redacción y frases de IA",
        "archivos": ["README.md", "simulador/CONTRATO.md", "src/plantillas.js", "formulario/index.html"],
        "pregunta": (
            "Revisa la redacción en español. Señala frases que suenen a texto de IA (por ejemplo «potente», "
            "«robusto», «sin fisuras», «en resumen», «cabe destacar», «no solo... sino también», listas de tres "
            "adjetivos), guiones largos, emojis, frases de relleno y palabras en inglés sin explicar."
        ),
    },
    "reproducible": {
        "titulo": "¿Se reproduce desde cero?",
        "archivos": ["README.md", "package.json", ".github/workflows/pruebas.yml", "scripts/e2e.mjs", "scripts/lib/n8n.mjs", ".env.ejemplo"],
        "pregunta": (
            "Imagina que clonas el repo en un computador nuevo con solo Node 24. Sigue los pasos del README "
            "uno por uno. Señala cada paso que fallaría o que falta: dependencias no dichas, rutas fijas de un "
            "computador, puertos, variables de entorno, archivos que no están en el repo, diferencias entre "
            "Windows y Linux."
        ),
    },
}


def gpu_libre() -> tuple[bool, str]:
    if not shutil.which("ollama"):
        return False, "No encontré el comando ollama."
    ps = subprocess.run(["ollama", "ps"], capture_output=True, text=True, encoding="utf-8", errors="replace")
    if ps.returncode != 0:
        return False, "ollama ps falló: " + (ps.stderr or ps.stdout).strip()
    cargados = [linea for linea in ps.stdout.strip().splitlines()[1:] if linea.strip()]
    if cargados:
        return False, "Ollama ya tiene un modelo cargado:\n" + "\n".join(cargados) + "\nEspere a que termine o descárguelo."
    if not shutil.which("nvidia-smi"):
        return False, "No encontré nvidia-smi para revisar la memoria de la GPU."
    smi = subprocess.run(
        ["nvidia-smi", "--query-gpu=memory.used,memory.total,utilization.gpu", "--format=csv,noheader,nounits"],
        capture_output=True, text=True, encoding="utf-8", errors="replace",
    )
    if smi.returncode != 0:
        return False, "nvidia-smi falló: " + smi.stderr.strip()
    usada, total, uso = (int(x.strip()) for x in smi.stdout.strip().splitlines()[0].split(","))
    libre = total - usada
    if libre < VRAM_LIBRE_MINIMA_MB or uso > 30:
        return False, f"La GPU está ocupada: {usada} MB usados de {total} MB, {uso} % de uso. Hacen falta {VRAM_LIBRE_MINIMA_MB} MB libres."
    return True, f"GPU libre: {libre} MB disponibles, {uso} % de uso."


def leer_archivos(rutas: list[str]) -> str:
    partes = []
    for ruta in rutas:
        archivo = RAIZ / ruta
        if not archivo.exists():
            partes.append(f"===== {ruta} =====\n(no existe)\n")
            continue
        lineas = archivo.read_text(encoding="utf-8").splitlines()
        numeradas = "\n".join(f"{i + 1:4d}| {linea}" for i, linea in enumerate(lineas))
        partes.append(f"===== {ruta} =====\n{numeradas}\n")
    texto = "\n".join(partes)
    if len(texto) > LIMITE_CARACTERES:
        texto = texto[:LIMITE_CARACTERES] + "\n(… recortado por tamaño)"
    return texto


def preguntar(modelo: str, mensaje: str) -> str:
    cuerpo = json.dumps({
        "model": modelo,
        "stream": False,
        "options": {"temperature": 0.1, "num_ctx": 65536},
        "messages": [
            {"role": "system", "content": "Eres un revisor de código cuidadoso. Solo afirmas lo que puedes señalar en el texto."},
            {"role": "user", "content": mensaje},
        ],
    }).encode("utf-8")
    pedido = urllib.request.Request(OLLAMA + "/api/chat", data=cuerpo, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(pedido, timeout=1800) as respuesta:
        datos = json.load(respuesta)
    return datos["message"]["content"]


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--modelo", default=MODELO_POR_DEFECTO)
    parser.add_argument("--angulo", choices=sorted(ANGULOS), help="Revisar solo este ángulo")
    args = parser.parse_args()

    libre, mensaje = gpu_libre()
    print(mensaje)
    if not libre:
        print("No se corrió la revisión.")
        return 2

    try:
        urllib.request.urlopen(OLLAMA + "/api/tags", timeout=5).read()
    except (urllib.error.URLError, TimeoutError) as error:
        print(f"Ollama no responde en {OLLAMA}: {error}")
        return 2

    SALIDA.mkdir(parents=True, exist_ok=True)
    angulos = [args.angulo] if args.angulo else list(ANGULOS)
    fallidos = []
    for clave in angulos:
        angulo = ANGULOS[clave]
        print(f"Revisando: {angulo['titulo']} con {args.modelo}…", flush=True)
        inicio = time.time()
        texto = leer_archivos(angulo["archivos"])
        mensaje_angulo = f"{angulo['pregunta']}\n\n{FORMATO}\n\nArchivos (con número de línea):\n\n{texto}"
        respuesta = preguntar(args.modelo, mensaje_angulo)
        if not respuesta.strip():
            print("  respuesta vacía, reintento una vez…", flush=True)
            respuesta = preguntar(args.modelo, mensaje_angulo)
        if not respuesta.strip():
            respuesta = "ERROR: el modelo no respondió"
            fallidos.append(clave)
        segundos = round(time.time() - inicio)
        destino = SALIDA / f"{clave}.md"
        destino.write_text(
            f"# {angulo['titulo']}\n\n"
            f"- Modelo: {args.modelo}\n- Fecha: {time.strftime('%Y-%m-%d %H:%M')}\n- Duración: {segundos} s\n"
            f"- Archivos: {', '.join(angulo['archivos'])}\n"
            "- Ojo: es una segunda opinión. Cada hallazgo se comprueba a mano antes de aceptarlo.\n\n"
            f"{respuesta.strip()}\n",
            encoding="utf-8",
        )
        print(f"  listo en {segundos} s: {destino.relative_to(RAIZ)}")
    print(f"Resumen: {len(angulos) - len(fallidos)} de {len(angulos)} ángulos con respuesta, {len(fallidos)} fallidos.")
    if fallidos:
        print("Ángulos fallidos (el modelo no respondió): " + ", ".join(fallidos))
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
