#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
swiftc -O main.swift -o vector-exp
./vector-exp dataset.json results.md
