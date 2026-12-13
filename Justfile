set windows-shell := ["powershell.exe", "-NoProfile", "-Command"]

default:
    @just --list

build:
    just -f vestmarket/Justfile build

test:
    just -f vestmarket/Justfile test

clean:
    just -f vestmarket/Justfile clean

frontend:
    just -f vestmarket/Justfile frontend
