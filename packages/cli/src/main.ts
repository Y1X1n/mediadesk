#!/usr/bin/env node
import process from 'node:process';
import { runCli } from './run.js';

process.exitCode = await runCli({ env: process.env });
