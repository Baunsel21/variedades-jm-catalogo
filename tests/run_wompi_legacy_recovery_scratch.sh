#!/usr/bin/env bash
printf '%s\n' 'BLOQUEADO: runner retirado; dependía del clúster PostgreSQL del sistema y no se conecta ni modifica destinos.' >&2
exit 2
