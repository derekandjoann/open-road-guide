'use client';

// Keeps a map problem inside the map.
//
// Maps are drawn with WebGL. Some browsers don't have it, and neither does
// Google's page renderer. Without this, one failed map replaced the whole page
// with "This page couldn't load".
import { Component } from 'react';

export default class MapBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { failed: false };
  }

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(err) {
    console.warn('Map left out:', err?.message?.slice(0, 120));
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}
